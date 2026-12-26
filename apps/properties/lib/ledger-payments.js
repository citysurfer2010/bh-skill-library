'use strict';
/**
 * The money: bookings of the rent accounts read from BH Finanzen (each once, never changed, nothing written there) and payments
 * entered by hand (platform, cash, transfer without a bank fetch). Nothing is ever transferred.
 */
const { all, one, run, nowIso } = require('./db');
const guarded = require('./refusals');
const apps = require('./apps');
const { only, yes } = require('./values');
const { today, addDays } = require('./dates');
const { accountOf, dayOf, unitsOf } = require('./computed');
const { fail } = require('./errors');
const cal = require('./ledger-calendar');
const f = require('./ledger-input');
const { knownSender } = require('./ledger-match');
const { put } = require('./ledger-shares');
const { numberOf, idOf, agreementOf, ledgerAgreements, settingsOf, isSetUp, requireSetUp, countsFrom, note, insert, stamp } = require('./ledger-common');
const reconcile = require('./ledger-reconcile');
const { date, euro } = require('./format');

/** Rent accounts with the tenancies that are paid into them → Map account id → [agreement] */
function accounts() {
  const out = new Map();
  for (const a of ledgerAgreements()) {
    const { ledger_from } = settingsOf(a);
    const numbers = new Set([dayOf(a), a.start_on, ledger_from ? cal.firstOf(ledger_from) : a.start_on].map((on) => accountOf(a, unitsOf(a, on)[0], 'rent', on)?.number).filter(Boolean));
    for (const number of numbers) {
      const { id } = one('SELECT id FROM bank_account WHERE number = ?', number);
      out.set(id, [...(out.get(id) || []), a]);
    }
  }
  return out;
}

/**
 * Asks BH Finanzen; what cannot be read is said, never taken as empty. → { bookings: [{ account, item }], failed }
 * all: also the accounts nobody has set up yet, from the begin of the tenancy (the preview for the first build).
 */
async function fetchBank(user, { all = false } = {}) {
  const bookings = []; const failed = []; const fetched = [];
  for (const [id, list] of accounts()) {
    const { iban, number } = one('SELECT iban, number FROM bank_account WHERE id = ?', id);
    const wanted = all ? list : list.filter(isSetUp);
    if (!wanted.length) continue;
    // before the first month: rent for it may have been paid early
    const from = wanted.map((a) => (isSetUp(a) ? countsFrom(a) : addDays(a.start_on, -90))).sort()[0];
    if (from > today()) continue;
    try {
      const out = await apps.get('finance', `/bookings?iban=${iban}&from=${from}&to=${today()}`, user, 60_000);
      if (!Array.isArray(out.items)) throw fail('BH Finanzen antwortet nicht wie erwartet', 502);
      bookings.push(...out.items.map((item) => ({ account: id, item })));
      fetched.push({ account: id, from });
    } catch (e) { failed.push({ account: number, message: e.message }); }
  }
  return { bookings, failed, fetched };
}

/** Inside a transaction. Incoming money is kept; money going out only when it went to somebody who pays or rents here. → count */
function importBank(bank, actor) {
  const { bookings } = bank;
  let count = 0;
  const replaced = reconcile.compare(bank);
  const map = accounts();
  const sorted = [...bookings].sort((a, b) => a.item.booked_on.localeCompare(b.item.booked_on) || b.item.amount_cents - a.item.amount_cents);
  for (const { account, item } of sorted) {
    if (!item.amount_cents || one('SELECT 1 FROM ledger_payment WHERE finance_id = ?', String(item.id))) continue;
    const row = { account, booked_on: item.booked_on, amount_cents: item.amount_cents, counterparty: item.counterparty || '', iban: String(item.iban || '').replace(/\s/g, '').toUpperCase(), text: item.text || '' };
    if (row.amount_cents < 0 && !knownSender(row, map.get(account) || []) && !reconcile.looksReturned(row)) continue;
    const id = insert('ledger_payment', { source: 'bank', finance_id: String(item.id), method: 'bank', ...row, ...stamp(actor) });
    replaced(id, row);
    count += 1;
  }
  return count;
}

/** The same amount of this tenancy a few days apart: probably the same money, so ask before counting it twice. */
function warnTwice(a, booked, signed) {
  const known = one(`SELECT p.id, p.booked_on FROM ledger_payment p JOIN ledger_share s ON s.payment = p.id WHERE s.agreement = ? AND s.target = 'rent' AND s.released_at IS NULL
    AND p.cancelled_at IS NULL AND p.amount_cents = ? AND p.booked_on BETWEEN ? AND ? ORDER BY p.id`, a.id, signed, addDays(booked, -5), addDays(booked, 5));
  if (known) throw fail(`${numberOf('payment', known.id)} vom ${date(known.booked_on)} über ${euro(Math.abs(signed))} ist schon gebucht. Ist das eine zweite Zahlung?`, 409, { code: 'possible_duplicate' });
}

const FIELDS = ['agreement', 'booked_on', 'amount_cents', 'direction', 'method', 'fee_cents', 'text', 'purpose', 'document_ref', 'month', 'kind', 'item', 'external_key', 'confirm_duplicate'];

/** A payment by hand, assigned in the same step. purpose deposit: a note only, the deposit has its own account. */
function manual(input, actor) {
  only(input, FIELDS);
  return guarded(() => {
    const key = f.words(input.external_key, 120);
    const known = key && one('SELECT id FROM ledger_payment WHERE created_by = ? AND external_key = ?', actor.email, key);
    if (known) return { payment: numberOf('payment', known.id), duplicate: true };
    const a = agreementOf(input.agreement, { write: true });
    const method = String(input.method || '');
    if (!['platform', 'cash', 'transfer'].includes(method)) throw fail('Zahlweg ist platform, cash oder transfer');
    const direction = String(input.direction || 'in');
    if (!['in', 'out'].includes(direction)) throw fail('Richtung ist in (Eingang) oder out (Auszahlung)');
    const booked = f.day(input.booked_on, 'Datum');
    if (!booked || booked > today()) throw fail('Datum: fehlt oder liegt in der Zukunft');
    const amount = f.cents(input.amount_cents, 'Betrag');
    const fee = f.cents(input.fee_cents, 'Gebühr', { signed: true, optional: true }) || 0;
    if (fee < 0 || fee >= amount) throw fail('Gebühr: zwischen 0 und dem Betrag');
    const purpose = String(input.purpose || 'rent');
    if (!['rent', 'deposit'].includes(purpose)) throw fail('Zweck ist rent oder deposit');
    if (purpose === 'rent') requireSetUp(a);
    if (purpose === 'rent' && !yes(input.confirm_duplicate)) warnTwice(a, booked, direction === 'in' ? amount : -amount);
    const id = insert('ledger_payment', { source: 'manual', method, booked_on: booked, amount_cents: direction === 'in' ? amount : -amount, fee_cents: fee, text: f.words(input.text), document_ref: f.doc(input.document_ref), external_key: key, ...stamp(actor) });
    put(one('SELECT * FROM ledger_payment WHERE id = ?', id), { target: purpose, agreement: a, amount_cents: amount, month: input.month, kind: input.kind, item: input.item }, 'manual', actor);
    note(a.id, actor, 'payment', numberOf('payment', id));
    return { payment: numberOf('payment', id), agreement: a.number };
  });
}

/** Only payments entered by hand; a bank booking stays, its assignment can be released. */
function cancel(ref, input, actor) {
  only(input, ['reason']);
  const reason = f.words(input.reason);
  if (!reason) throw fail('Grund für das Storno fehlt');
  return guarded(() => {
    const p = one('SELECT * FROM ledger_payment WHERE id = ?', idOf('payment', ref));
    if (!p) throw fail('Diese Zahlung gibt es nicht', 404);
    if (p.source !== 'manual') throw fail('Eine Bankbuchung wird nicht storniert; die Zuordnung lösen', 409);
    if (p.cancelled_at) throw fail('Diese Zahlung ist schon storniert', 409);
    if (one('SELECT 1 FROM ledger_share WHERE linked = ? AND released_at IS NULL', p.id)) throw fail('Mit dieser Zahlung ist ein Bankeingang verknüpft; erst die Verknüpfung lösen', 409);
    const agreements = all('SELECT DISTINCT agreement FROM ledger_share WHERE payment = ? AND released_at IS NULL AND agreement IS NOT NULL', p.id);
    run('UPDATE ledger_share SET released_at = ?, released_by = ?, release_reason = ? WHERE payment = ? AND released_at IS NULL', nowIso(), actor.email, `Storno: ${reason}`, p.id);
    run('UPDATE ledger_payment SET cancelled_at = ?, cancelled_by = ?, cancel_reason = ? WHERE id = ?', nowIso(), actor.email, reason, p.id);
    for (const { agreement } of agreements) note(agreement, actor, 'payment_cancel', `${numberOf('payment', p.id)}: ${reason}`);
    return { payment: numberOf('payment', p.id), cancelled: true };
  });
}

module.exports = { accounts, fetchBank, importBank, manual, cancel };
