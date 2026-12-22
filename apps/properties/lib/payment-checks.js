'use strict';
/** Standing orders against what is owed, and against what the bank really did (bookings of BH Finanzen). */
const { one } = require('./db');
const { today, addDays, addMonths } = require('./dates');
const { euro, date, ibanGroups } = require('./format');
const { PER_YEAR, orderAt, keysOf } = require('./obligations');

const STEP = { monthly: 1, quarterly: 3, half_year: 6, yearly: 12 };
const sum = (list) => list.reduce((s, n) => s + n, 0);
const warn = (code, text) => ({ severity: 'warning', code, text });
const info = (code, text) => ({ severity: 'info', code, text });

/** The day a new version of an order would start: the day of the change, or today if the order already runs that long. */
const startAt = (day, order) => (order && day > order.valid_from ? day : today());
const yearlyOf = (o) => (o ? o.amount_cents * PER_YEAR[o.interval] : 0);
const accountOf = (id) => (id ? one('SELECT number, iban, phone_confirmed_on FROM bank_account WHERE id = ?', id) : null);

/** Amount and receiver of the orders against the series, today and on every coming change → notices; the first change only. */
function targetNotices(series, chains) {
  const days = [today(), ...new Set(series.flatMap((s) => s.changes()))].sort();
  const out = [];
  const debit = chains.every((c) => c.at(-1).method === 'direct_debit');
  for (const day of days) {
    const owed = series.map((s) => s.yearly(day)).filter((v) => v !== null);
    const orders = chains.map((c) => orderAt(c, day)).filter(Boolean);
    if (!owed.length) continue;
    const want = sum(owed); const have = sum(orders.map(yearlyOf));
    const tolerance = sum(orders.map((o) => PER_YEAR[o.interval]));
    if (Math.abs(want - have) <= tolerance) continue;
    const single = orders.length === 1 ? orders[0] : null;
    const per = single ? PER_YEAR[single.interval] : 12;
    const since = day === today() ? [...series.map((s) => s.since()), ...orders.map((o) => o.valid_from)].filter(Boolean).sort().at(-1) || day : day;
    const way = series.flatMap((s) => s.parts(day)).map((p) => `${p.label} ${euro(p.monthly_cents)}`).join(' + ');
    if (debit) { out.push(info('direct_debit', `Lastschrift: ab ${date(since)} werden ${euro(Math.round(want / per))} eingezogen, kein Handlungsbedarf.`)); break; }
    // what is missing for the past is one number of its own (retroactive)
    // with several orders there is no one amount to enter into one of them
    out.push({ ...warn('adjust_amount', `Dauerauftrag anpassen: von ${euro(Math.round(have / per))} auf ${euro(Math.round(want / per))} ab ${date(since)} (${way} je Monat).`),
      target_cents: single ? Math.round(want / per) : null, from: startAt(since, single), order: single?.number || null });
    break;
  }
  if (!debit) out.push(...payeeNotices(series, chains, days));
  return out;
}

/** The receiver of each order against what it pays: a new account, or obligations with different accounts in one order. */
function payeeNotices(series, chains, days) {
  const out = [];
  const byKey = new Map(series.map((s) => [s.key, s]));
  for (const chain of chains) {
    const paid = keysOf(chain.at(-1)).map((k) => byKey.get(k)).filter(Boolean);
    for (const day of days) {
      const order = orderAt(chain, day);
      if (!order || order.method === 'direct_debit') continue;
      const wanted = [...new Set(paid.map((s) => s.payee(day)).filter(Boolean))];
      if (wanted.length > 1) {
        const names = wanted.map((id) => accountOf(id).number).join(', ');
        out.push({ ...warn('payee_split', `Der Auftrag ${order.number} zahlt Verpflichtungen mit verschiedenen Empfängerkonten (${names}): je Empfänger einen eigenen Auftrag anlegen.`), order: order.number });
        break;
      }
      const [want] = wanted;
      if (!want || !order.payee_account || order.payee_account === want) continue;
      const account = accountOf(want);
      const since = day === today() ? one('SELECT valid_from AS d FROM bank_account WHERE id = ?', want).d : day;
      out.push({ ...warn('adjust_payee', `Dauerauftrag anpassen: Empfängerkonto ab ${date(since)} ist ${ibanGroups(account.iban)} (${account.number}).`
        + (account.phone_confirmed_on ? '' : ' Neue IBAN vor der Änderung telefonisch bestätigen.')), account: account.number, from: startAt(since, order), order: order.number });
      break;
    }
  }
  return out;
}

/** The days an order should have run, newest first, not younger than five days. */
function lastDue(o) {
  const start = o.first_on || o.valid_from;
  const day = String(o.execution_day || Number(start.slice(8))).padStart(2, '0');
  let due = null;
  for (let m = `${start.slice(0, 7)}-01`; ; m = addMonths(m, STEP[o.interval])) {
    let d = `${m.slice(0, 7)}-${day}`;
    if (d > addDays(addMonths(m, 1), -1)) d = addDays(addMonths(m, 1), -1);
    if (d > addDays(today(), -5)) return due;
    if (d >= o.valid_from && (!o.valid_to || d <= o.valid_to)) due = d;
  }
}

/**
 * All orders of one account to one receiver together, so that each booking counts for one order only.
 * bookings: those of the order account; a negative amount left it. → Map order id → notices
 */
function matchBookings(orders, iban, bookings) {
  const out = new Map(orders.map((o) => [o.id, []]));
  const clean = (b) => String(b.iban || '').replace(/ /g, '');
  const sorted = [...bookings].sort((a, b) => a.booked_on.localeCompare(b.booked_on));
  const paid = sorted.filter((b) => b.amount_cents < 0 && clean(b) === iban && orders.some((o) => b.booked_on >= o.valid_from));
  const used = new Set();
  const dues = new Map(orders.map((o) => [o.id, lastDue(o)]));
  const near = (o, b) => dues.get(o.id) && b.booked_on >= addDays(dues.get(o.id), -5) && b.booked_on <= addDays(dues.get(o.id), 5);
  const matched = new Map();
  // exact amounts first, then whatever left the account around the due day
  for (const fits of [(o, b) => -b.amount_cents === o.amount_cents, () => true]) {
    for (const o of orders.filter((x) => !matched.has(x.id))) {
      const hit = paid.filter((b) => !used.has(b) && near(o, b) && fits(o, b)).at(-1);
      if (hit) { matched.set(o.id, hit); used.add(hit); }
    }
  }
  const amounts = new Set(orders.map((o) => o.amount_cents));
  for (const o of orders) {
    const own = matched.get(o.id);
    let other = own && -own.amount_cents !== o.amount_cents ? own : null;
    // a newer booking with an amount no order here has
    const newer = paid.filter((b) => !used.has(b) && !amounts.has(-b.amount_cents) && b.booked_on >= o.valid_from && (!own || b.booked_on > own.booked_on)).at(-1);
    if (newer) { other = newer; used.add(newer); }
    if (other) out.get(o.id).push(warn('booking_differs', `Abweichende Zahlung: am ${date(other.booked_on)} wurden ${euro(-other.amount_cents)} gebucht, der Auftrag lautet auf ${euro(o.amount_cents)}.`));
    if (dues.get(o.id) && !own) out.get(o.id).push({ ...warn('booking_missing', `Zahlung zum ${date(dues.get(o.id))} ist ausgeblieben (${euro(o.amount_cents)}).`), amount_cents: o.amount_cents, due_on: dues.get(o.id) });
  }
  const back = new Set();
  const incoming = (p, fits) => sorted.find((b) => !back.has(b) && b.amount_cents === -p.amount_cents && b.booked_on >= p.booked_on && b.booked_on <= addDays(p.booked_on, 14) && fits(b));
  for (const p of paid.filter((b) => b.booked_on >= addDays(today(), -90))) {
    const own = incoming(p, (b) => clean(b) === iban);
    // banks often leave the IBAN out on a return: that one is only possibly it
    const hit = own || incoming(p, (b) => !clean(b));
    if (!hit) continue;
    back.add(hit);
    const o = orders.find((x) => matched.get(x.id) === p) || orders.find((x) => x.amount_cents === -p.amount_cents) || orders[0];
    const what = `${euro(hit.amount_cents)} vom ${date(p.booked_on)}`;
    out.get(o.id).push(own ? warn('booking_returned', `Rücküberweisung: ${what} kamen am ${date(hit.booked_on)} zurück.`)
      : warn('booking_maybe_returned', `Möglicherweise zurück: am ${date(hit.booked_on)} kamen ${what} ohne IBAN herein. Kontoauszug prüfen.`));
  }
  return out;
}

module.exports = { targetNotices, matchBookings, yearlyOf, accountOf, warn, info };
