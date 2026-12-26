'use strict';
/** Start of the ledger with its opening balance, and the two flags of a claim. Every change is kept in the history. */
const { run, nowIso } = require('./db');
const guarded = require('./refusals');
const { only, yes } = require('./values');
const { today } = require('./dates');
const { euro } = require('./format');
const { fail } = require('./errors');
const cal = require('./ledger-calendar');
const { post } = require('./ledger-post');
const statements = require('./ledger-statements');
const f = require('./ledger-input');
const { agreementOf, settingsOf, note, insert, stamp, itemOf, refOf, numberOf } = require('./ledger-common');

function save(ref, input, actor) {
  only(input, ['ledger_from', 'opening_cents', 'opening_note', 'version']);
  return guarded(() => {
    const a = agreementOf(ref, { write: true });
    const old = settingsOf(a);
    if (Number(input.version) !== old.version) throw fail('Jemand hat das Konto inzwischen geändert oder version fehlt. Bitte neu laden.', 409, { code: 'version' });
    const from = f.month(input.ledger_from === undefined ? old.ledger_from : input.ledger_from, 'Buchungsbeginn');
    if (from < cal.monthOf(a.start_on)) throw fail('Buchungsbeginn: nicht vor dem Vertragsbeginn');
    if (a.end_on && from > cal.monthOf(a.end_on)) throw fail('Buchungsbeginn: nicht nach dem Vertragsende');
    if (from > cal.monthOf(today() > a.start_on ? today() : a.start_on)) throw fail('Buchungsbeginn: nicht in der Zukunft');
    const opening = f.cents(input.opening_cents, 'Anfangssaldo', { signed: true, optional: true }) ?? old.opening_cents;
    const text = input.opening_note === undefined ? old.opening_note : f.words(input.opening_note);
    if (opening && !text) throw fail('Zum Anfangssaldo gehört eine Notiz');
    run(`INSERT INTO ledger_account (agreement, ledger_from, opening_cents, opening_note, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(agreement) DO UPDATE SET ledger_from = excluded.ledger_from, opening_cents = excluded.opening_cents, opening_note = excluded.opening_note, updated_by = excluded.updated_by, updated_at = excluded.updated_at, version = version + 1`,
    a.id, from, opening, text, actor.email, nowIso());
    note(a.id, actor, 'ledger_start', `ab ${from}, Anfangssaldo ${euro(opening)} (vorher ${old.ledger_from ? `ab ${old.ledger_from}, ${euro(old.opening_cents)}` : 'nicht eingerichtet'})`);
    const booked = post(a, actor);
    return { agreement: a.number, ...settingsOf(a), ...booked };
  });
}

const FLAGS = { no_auto: 'nicht automatisch verrechnen', no_overdue: 'nicht als überfällig melden' };

/** „Nicht automatisch verrechnen“ and „nicht als überfällig melden“, each with a reason, the second optionally until a day. */
function flag(ref, input, actor) {
  only(input, ['item', 'flag', 'active', 'until', 'reason']);
  return guarded(() => {
    const a = agreementOf(ref, { write: true });
    const name = String(input.flag || '');
    if (!Object.hasOwn(FLAGS, name)) throw fail('Kennzeichen ist no_auto oder no_overdue');
    const item = itemOf(a, input.item);
    if (item.amount_cents <= 0) throw fail('Nur eine Forderung bekommt ein Kennzeichen');
    const active = input.active === undefined ? true : yes(input.active);
    const reason = f.words(input.reason);
    if (!reason) throw fail('Grund: fehlt');
    const until = f.day(input.until, 'Bis');
    insert('ledger_flag', { agreement: a.id, ref: refOf(item), flag: name, active: active ? 1 : 0, until, reason, ...stamp(actor) });
    note(a.id, actor, name, `${numberOf('item', item.id)} ${active ? 'gesetzt' : 'entfernt'}: ${reason}`);
    return { agreement: a.number, item: numberOf('item', item.id), flag: name, label: FLAGS[name], active, until, reason };
  });
}

/** „Bitte prüfen“ done: the amount a later start moved into the opening balance is right there. A changed amount is said again. */
function confirm(ref, input, actor) {
  only(input, ['code', 'year', 'amount_cents']);
  return guarded(() => {
    const a = agreementOf(ref, { write: true });
    if (input.code !== 'statement_in_opening') throw fail('Diesen Hinweis kann man nicht bestätigen');
    const year = Number(input.year);
    const notice = statements.due(a).notices.find((n) => n.code === input.code && n.year === year);
    if (!notice) throw fail('Diesen Hinweis gibt es nicht (mehr)', 409);
    const cents = notice.confirm.amount_cents;
    if (Number(input.amount_cents) !== cents) throw fail('Der Betrag hat sich geändert. Bitte neu laden.', 409);
    run('INSERT INTO ledger_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', statements.seenKey(a, year), String(cents));
    note(a.id, actor, 'opening_confirmed', `${year}: ${euro(cents)} sind im Anfangssaldo enthalten`);
    return { agreement: a.number, code: input.code, year, amount_cents: cents, confirmed: true };
  });
}

module.exports = { save, flag, confirm };
