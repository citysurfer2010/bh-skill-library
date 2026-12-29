'use strict';
/**
 * Which tenancy a bank booking belongs to. Automatic only on one clear hit: a confirmed payer IBAN, or the full name of a tenant
 * together with a fitting amount, and nothing that speaks against it. Everything else is a proposal with its reason, booked with
 * one click.
 */
const { all, one, run, memo, nowIso } = require('./db');
const { addDays } = require('./dates');
const { date, euro } = require('./format');
const cal = require('./ledger-calendar');
const soll = require('./ledger-soll');
const { stateOf } = require('./ledger-state');
const { nameIn, wishOf } = require('./ledger-text');
const { put, rest } = require('./ledger-shares');
const reconcile = require('./ledger-reconcile');
const deposits = require('./ledger-deposit-hints');
const { numberOf, countsFrom, isSetUp, settingsOf, tenantsOf, unitLabel, note } = require('./ledger-common');

const DEPOSIT_WORD = /kaution|mietsicherheit/i;
const PAYOUT_WORD = /guthaben|kaution|erstattung|abrechnung/i;

const payersOf = (a) => all('SELECT iban FROM ledger_payer WHERE agreement = ? AND removed_at IS NULL', a.id).map((r) => r.iban);
const paidFrom = (a, iban) => !!iban && !!one("SELECT 1 FROM ledger_share s JOIN ledger_payment p ON p.id = s.payment WHERE s.agreement = ? AND s.target = 'rent' AND p.iban = ? AND s.released_at IS NULL", a.id, iban);
const named = (a, text) => tenantsOf(a).some((name) => nameIn(name, text));
const knownSender = (p, list) => list.some((a) => payersOf(a).includes(p.iban) || paidFrom(a, p.iban) || named(a, p.counterparty));
const people = (a) => tenantsOf(a).map((n) => n.toLowerCase()).sort().join('|');
/** The payer or the text points to this tenancy, whether or not its account is set up. */
const related = (a, p) => (!!p.iban && payersOf(a).includes(p.iban)) || paidFrom(a, p.iban) || named(a, p.counterparty) || named(a, p.text);
const running = (a, day) => a.start_on <= day && (!a.end_on || a.end_on >= day);

/** What a month costs around the booking day: this one or the next. */
const monthTotal = memo((a, m) => soll.monthRows(a, m).rows.reduce((s, r) => s + r.amount_cents, 0), (a, m) => `${a.id}:${m}`);
const monthlyOf = (a, p) => [cal.monthOf(p.booked_on), cal.nextMonth(cal.monthOf(p.booked_on))].map((m) => monthTotal(a, m));
const openOn = (state, day) => state.claims.filter((c) => c.date <= day).reduce((s, c) => s + c.open, 0);

/** What speaks for each tenancy of the account, best first. */
function candidates(p, list) {
  return list.filter((a) => p.booked_on >= countsFrom(a)).map((a) => {
    const state = stateOf(a);
    const iban = !!p.iban && payersOf(a).includes(p.iban);
    const name = named(a, p.counterparty);
    const mentioned = named(a, p.text);
    const monthly = monthlyOf(a, p).includes(p.amount_cents);
    const open = state.balance === p.amount_cents;
    const deposit = DEPOSIT_WORD.test(p.text) || (!monthly && deposits.amounts(a).includes(Math.abs(p.amount_cents)));
    const before = !iban && paidFrom(a, p.iban);
    const ended = !!a.end_on && a.end_on < p.booked_on && state.balance <= 0;
    const reasons = [iban && 'bestätigter Zahler', before && 'hat schon von diesem Konto gezahlt', name && 'Name des Mieters', mentioned && 'Name im Verwendungszweck',
      monthly && 'Betrag wie Monatssoll', open && 'Betrag wie offene Summe', deposit && 'passt zur Kaution', ended && 'Vertrag beendet, nichts offen'].filter(Boolean);
    const score = (iban ? 8 : 0) + (before ? 4 : 0) + (name ? 4 : 0) + (mentioned ? 4 : 0) + (monthly || open ? 2 : 0) + (deposit ? 1 : 0) + ((name || mentioned) && (monthly || open) ? 4 : 0);
    return { a, state, iban, name, mentioned, fits: monthly || open, deposit, ended, reasons, score };
  }).filter((c) => c.score > 0).sort((x, y) => x.ended - y.ended || y.score - x.score);
}

/** Somebody else of this account is named, also one whose account is not set up or does not count this day. */
const namesOther = (a, p, list) => list.some((o) => o.id !== a.id && people(o) !== people(a) && (named(o, p.counterparty) || named(o, p.text))
  && !(isSetUp(o) && o.end_on && o.end_on < p.booked_on && stateOf(o).balance <= 0));

/** → { sure: the one tenancy to book to } or { doubt: why a person has to look } */
function judge(p, found, list) {
  const open = found.filter((c) => !c.ended);
  const clear = open.filter((c) => c.iban || (c.name && c.fits));
  if (clear.length !== 1) return { doubt: clear.length ? 'Passt zu mehreren Mietverhältnissen' : null };
  const [c] = clear;
  const others = open.filter((o) => o !== c);
  if (namesOther(c.a, p, list)) return { doubt: 'Nennt einen anderen Mieter dieses Kontos' };
  if (!c.fits && others.some((o) => o.fits)) return { doubt: 'Der Betrag passt zu einem anderen Mietverhältnis' };
  if (c.deposit || DEPOSIT_WORD.test(p.text)) return { doubt: 'Passt zur Kaution' };
  // while the deposit is not paid in full, more than a month and not just what is open may contain a part of it
  if (deposits.open(c.a) && p.amount_cents > Math.max(...monthlyOf(c.a, p)) && p.amount_cents !== openOn(c.state, p.booked_on)) return { doubt: 'Kaution noch nicht voll bezahlt, der Betrag liegt über der Monatsmiete' };
  const wish = wishOf(p.text, p.booked_on);
  if (wish?.month && wish.month < settingsOf(c.a).ledger_from) return { doubt: 'Der Verwendungszweck nennt einen Monat vor dem Buchungsbeginn' };
  return { sure: c };
}

/** A payment by hand (platform) that this bank booking could be the payout of. */
const linkable = (p) => all(`SELECT id, booked_on, amount_cents, fee_cents, text FROM ledger_payment m WHERE source = 'manual' AND method <> 'cash' AND cancelled_at IS NULL AND abs(amount_cents) - fee_cents = ? AND (amount_cents > 0) = ?
  AND booked_on BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM ledger_share s WHERE s.linked = m.id AND s.released_at IS NULL)`, Math.abs(p.amount_cents), p.amount_cents > 0 ? 1 : 0, addDays(p.booked_on, -21), addDays(p.booked_on, 21));

/** Money going back to the one who paid, same amount, shortly after: the payment is taken back and the claim is open again. */
function returned(p, actor) {
  if (p.amount_cents >= 0 || !p.iban || PAYOUT_WORD.test(p.text)) return false;
  const original = one(`SELECT i.* FROM ledger_payment i WHERE i.source = 'bank' AND i.account = ? AND i.iban = ? AND i.amount_cents = ? AND i.booked_on BETWEEN ? AND ?
    AND EXISTS (SELECT 1 FROM ledger_share s WHERE s.payment = i.id AND s.target = 'rent' AND s.released_at IS NULL) ORDER BY i.booked_on DESC, i.id DESC`, p.account, p.iban, -p.amount_cents, addDays(p.booked_on, -30), p.booked_on);
  if (!original) return false;
  const shares = all("SELECT * FROM ledger_share WHERE payment = ? AND released_at IS NULL AND target = 'rent'", original.id);
  // a tenant in credit gets money back: that is a payout for a person to book
  if (shares.some((s) => stateOf(one('SELECT * FROM agreement WHERE id = ?', s.agreement)).balance <= p.amount_cents)) return false;
  const reason = `Rücklastschrift oder Rückzahlung am ${date(p.booked_on)}`;
  run('UPDATE ledger_share SET released_at = ?, released_by = ?, release_reason = ? WHERE payment = ? AND released_at IS NULL', nowIso(), actor.email, reason, original.id);
  put(original, { target: 'return', payment: numberOf('payment', p.id), reason }, 'auto_return', actor);
  put(p, { target: 'return', payment: numberOf('payment', original.id), reason }, 'auto_return', actor);
  for (const s of shares) note(s.agreement, actor, 'payment_returned', `${numberOf('payment', original.id)}: ${reason}, ${euro(-p.amount_cents)}`);
  return true;
}

/** Inside a transaction: bank bookings that were never assigned; a released assignment stays released. map: Map account → agreements */
function auto(map, actor) {
  let count = 0;
  const fresh = all(`SELECT * FROM ledger_payment p WHERE source = 'bank' AND NOT EXISTS (SELECT 1 FROM ledger_share s WHERE s.payment = p.id) ORDER BY booked_on, amount_cents DESC, id`);
  for (const p of fresh) {
    if (!rest(p) || reconcile.waits(p.id)) continue;
    if (p.amount_cents < 0) { if (returned(p, actor)) count += 1; continue; }
    const list = map.get(p.account) || [];
    const { sure } = judge(p, candidates(p, list), list);
    if (!sure || linkable(p).length) continue;
    put(p, { target: 'rent', agreement: sure.a }, sure.iban ? 'auto_iban' : 'auto_name', actor);
    note(sure.a.id, actor, 'payment_auto', numberOf('payment', p.id));
    count += 1;
  }
  return count;
}

const shownFor = (a) => ({ agreement: a.number, tenants: tenantsOf(a), unit: unitLabel(a) });

/** Outgoing money: the incoming payments of the same amount it may have given back. Sending one needs the reason it carries. */
function returnsOf(p, amount_cents) {
  return all(`SELECT DISTINCT i.id, i.booked_on, s.agreement FROM ledger_payment i JOIN ledger_share s ON s.payment = i.id AND s.target = 'rent' AND s.released_at IS NULL
    WHERE i.account = ? AND i.amount_cents = ? AND i.booked_on BETWEEN ? AND ? ORDER BY i.booked_on DESC, i.id DESC LIMIT 3`, p.account, -p.amount_cents, addDays(p.booked_on, -60), p.booked_on)
    .map((i) => ({ target: 'return', payment: numberOf('payment', i.id), ...shownFor(one('SELECT * FROM agreement WHERE id = ?', i.agreement)), amount_cents,
      reason: `Rückgabe der Zahlung vom ${date(i.booked_on)}`, reasons: [`gleicher Betrag wie der Eingang vom ${date(i.booked_on)}`] }));
}

/**
 * Whom an incoming payment is offered to. Payer or text point to somebody: only to those, also to one who cannot be booked yet.
 * Otherwise a fitting amount of a tenancy that has begun, and "it was paid into this account" only when exactly one runs that day.
 */
function offeredTo(p, list, found) {
  const scored = (a) => found.find((c) => c.a.id === a.id);
  const plain = (a, reason) => ({ a, reasons: [reason] });
  const named_ = list.filter((a) => related(a, p));
  if (named_.length) {
    return named_.map((a) => scored(a) || plain(a, named(a, p.counterparty) ? 'Name des Mieters' : named(a, p.text) ? 'Name im Verwendungszweck' : 'hat schon von diesem Konto gezahlt'))
      .sort((x, y) => !!x.ended - !!y.ended || (y.score || 0) - (x.score || 0)).map((c) => ({ ...c, related: true }));
  }
  const only = list.filter((a) => running(a, p.booked_on));
  const sole = (c) => only.length === 1 && only[0].id === c.a.id;
  const fitting = found.filter((c) => c.a.start_on <= p.booked_on);
  if (fitting.length) return fitting.map((c) => ({ ...c, related: sole(c) }));
  return only.length === 1 ? [{ ...plain(only[0], 'zahlt auf dieses Mietkonto'), related: true }] : [];
}

/** Why this one cannot be booked to right away, or nothing. */
const blocked = (a, p) => (!isSetUp(a) ? 'Konto noch nicht eingerichtet' : p.booked_on < countsFrom(a) ? 'liegt vor dem Buchungsbeginn dieses Kontos' : null);

/** Proposals for one unassigned booking; each is ready to be sent to the assign route (setup false: the account is set up first). */
function proposals(p, list) {
  const amount_cents = rest(p);
  const found = candidates(p, list);
  const offered = p.amount_cents > 0 ? offeredTo(p, list, found) : found;
  let out = offered.slice(0, 4).map((c) => {
    const why = p.amount_cents > 0 && blocked(c.a, p);
    return { target: c.deposit && !c.fits ? 'deposit' : 'rent', ...shownFor(c.a), amount_cents, reasons: why ? [why, ...c.reasons] : c.reasons, related: !!c.related, ...(isSetUp(c.a) ? {} : { setup: false }) };
  });
  const [first] = offered;
  if (first && p.amount_cents > 0 && !blocked(first.a, p)) {
    out = [...deposits.split(first, amount_cents, monthlyOf(first.a, p), shownFor(first.a)).map((x) => ({ ...x, related: !!first.related })), ...out];
  }
  const { doubt } = p.amount_cents > 0 ? judge(p, found, list) : {};
  const old = reconcile.replacementOf(p.id);
  const why = [doubt, old && `ersetzt vermutlich ${numberOf('payment', old)}: erst dort die Zuordnung lösen`].filter(Boolean);
  if (why.length && out.length) out[0] = { ...out[0], reasons: out[0].setup === false ? [...out[0].reasons, ...why] : [...why, ...out[0].reasons] };
  const links = linkable(p).map((m) => ({ target: 'link', payment: numberOf('payment', m.id), amount_cents, reasons: [`passt zur Zahlung vom ${date(m.booked_on)}`] }));
  return [...links, ...(p.amount_cents < 0 ? returnsOf(p, amount_cents) : []), ...out];
}

module.exports = { auto, proposals, knownSender, namesOther };
