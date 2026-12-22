'use strict';
/**
 * The list „Laufende Zahlungen“: what is owed per month and year, how it is paid and whether the standing orders still fit. An order
 * may pay several obligations and one obligation may have two orders: the sums are compared, per group that belongs together.
 * The app changes nothing at the bank.
 */
const { all, one } = require('./db');
const records = require('./records');
const apps = require('./apps');
const { resolve, only, validDay } = require('./values');
const { today, addDays, addMonths } = require('./dates');
const { euro, date } = require('./format');
const { allSeries } = require('./payment-series');
const { targetNotices, matchBookings, yearlyOf, accountOf, warn, info } = require('./payment-checks');
const { orderAt, chains, keysOf, arrears } = require('./obligations');
const { fail } = require('./errors');

// what has to be done at the bank, and which of it is settled by saying what was changed there
const TODO = ['adjust_amount', 'adjust_payee', 'payee_split', 'pay_account_ends', 'unconfirmed'];
const CONFIRMABLE = ['adjust_amount', 'adjust_payee', 'pay_account_ends', 'unconfirmed'];

/** Series and order chains that hang together. */
function groups(series) {
  const found = [...series.keys()].map((key) => ({ keys: new Set([key]), chains: [] }));
  for (const chain of chains()) {
    const keys = keysOf(chain.at(-1)).filter((k) => series.has(k));
    const hit = found.filter((g) => keys.some((k) => g.keys.has(k)));
    const merged = { keys: new Set([...keys, ...hit.flatMap((g) => [...g.keys])]), chains: [chain, ...hit.flatMap((g) => g.chains)] };
    for (const g of hit) found.splice(found.indexOf(g), 1);
    found.push(merged);
  }
  return found;
}

/** The open number of retroactive resolutions, once for everything that is paid together. */
function retroOf(owed) {
  const seen = new Set();
  let out = null;
  for (const s of owed.filter((x) => x.object === 'contract')) {
    const id = Number(s.key.slice(9));
    const found = seen.has(id) ? null : arrears(id);
    if (!found) continue;
    for (const c of found.contracts) seen.add(c);
    out = out ? { contracts: [...out.contracts, ...found.contracts], charges: [...out.charges, ...found.charges], months: Math.max(out.months, found.months), amount_cents: out.amount_cents + found.amount_cents,
      span: `${out.span}; ${found.span}`, note: out.note || found.note, way: `${out.way}; ${found.way}` } : found;
  }
  return out;
}

/**
 * A back payment and the payments that did not arrive as ONE amount to transfer. Nothing counts twice: the back payment is owed
 * minus what the orders say, a missed payment is what an order says and the bank did not do.
 */
function dueNow(retro, notices) {
  if (!(retro?.amount_cents > 0)) return null;
  const missed = notices.filter((n) => n.code === 'booking_missing');
  const missing = missed.reduce((s, n) => s + n.amount_cents, 0);
  return { total_cents: retro.amount_cents + missing, increase_cents: retro.amount_cents, missing_cents: missing, missing_on: missed.map((n) => n.due_on).sort() };
}

/** An own account of an order that has an end: the order has to move before. */
function accountEnds(order) {
  const a = one('SELECT number, valid_to FROM bank_account WHERE id = ?', order.pay_account);
  if (!a.valid_to || a.valid_to > addMonths(today(), 3)) return null;
  return { ...warn('pay_account_ends', `Das Auftragskonto ${a.number} ${a.valid_to < today() ? 'endete' : 'endet'} am ${date(a.valid_to)}: den Dauerauftrag auf ein anderes eigenes Konto umstellen.`), account: a.number, order: order.number };
}

function rowOf(group, series, booked) {
  const owed = [...group.keys].map((k) => series.get(k));
  const now = today();
  const running = group.chains.map((c) => orderAt(c, now)).filter(Boolean);
  const year = owed.reduce((s, x) => s + (x.yearly(now) || 0), 0);
  const notices = owed.flatMap((s) => s.notices());
  if (!owed.length) {
    if (running.length) notices.push(warn('no_obligation', `Auftrag ohne Verpflichtung: ${euro(running.reduce((s, o) => s + yearlyOf(o), 0) / 12)} je Monat laufen noch, etwa nach einem Verkauf.`));
  } else if (!group.chains.length) {
    if (owed.every((s) => s.method === 'direct_debit')) notices.push(info('direct_debit', 'Lastschrift: kein Auftrag nötig.'));
    else if (year) notices.push(warn('no_order', `Kein Auftrag hinterlegt: ${euro(Math.round(year / 12))} je Monat.`));
  } else notices.push(...targetNotices(owed, group.chains));
  for (const chain of group.chains) {
    const head = chain.at(-1);
    if (head.replaces && !head.confirmed_on) notices.push({ ...warn('unconfirmed', `Neue Fassung ${head.number} (${euro(head.amount_cents)} ab ${date(head.valid_from)}): in der Bank noch nicht bestätigt.`), target_cents: head.amount_cents, from: head.valid_from, order: head.number });
  }
  const retro = retroOf(owed);
  if (retro) notices.push(warn('retroactive', `Rückwirkender Beschluss: ${retro.way}. Nach dem Ausgleich beim Hausgeld „Erledigt am“ eintragen.`));
  for (const o of running) notices.push(...(booked.get(o.id) || []), ...[accountEnds(o)].filter(Boolean));
  const has = (test) => notices.some((n) => test(n.code));
  const first = owed[0];
  const payee = first ? first.payee(now) : running[0]?.payee_account;
  return { number: first?.number || group.chains[0][0].number, label: [...new Set(owed.map((s) => s.label))].join(', ') || 'Ohne Verpflichtung',
    obligations: owed.map((s) => ({ object: s.object, number: s.number, label: s.label, unit: s.unit?.number || null, unit_no: s.unit?.unit_no || null, parts: s.parts(now) })),
    month_cents: Math.round(year / 12), year_cents: year, payment_method: first?.method || running[0]?.method || null,
    pay_account: accountOf(first?.pay_account || running[0]?.pay_account)?.number || null, payee_account: accountOf(payee)?.number || null,
    orders: group.chains.map((c) => { const o = orderAt(c, now) || c.at(-1); return { number: o.number, version: o.version, amount_cents: o.amount_cents, interval: o.interval, method: o.method, pending: c.at(-1).id === o.id ? null : c.at(-1).number }; }),
    retroactive: retro, due_now: dueNow(retro, notices), notices: notices.map((n) => ({ ...n, todo: TODO.includes(n.code), confirmable: CONFIRMABLE.includes(n.code) })), adjust: has((c) => TODO.includes(c)), no_order: has((c) => c === 'no_order'),
    mismatch: has((c) => String(c).startsWith('booking_') || c === 'no_obligation') };
}

/** Recurring outgoing payments without an order: a proposal, stored only when a person creates the order. */
function proposals(bookings) {
  const known = new Set(all('SELECT b.iban FROM standing_order o JOIN bank_account b ON b.id = o.payee_account WHERE o.archived_at IS NULL').map((r) => r.iban));
  const out = [];
  for (const [account, list] of bookings) {
    const by = new Map();
    for (const b of list) {
      const iban = String(b.iban || '').replace(/ /g, '');
      if (b.amount_cents < 0 && iban && !known.has(iban)) by.set(`${iban}|${b.amount_cents}`, [...(by.get(`${iban}|${b.amount_cents}`) || []), b]);
    }
    for (const hits of by.values()) {
      if (hits.length < 3) continue;
      const days = hits.map((h) => h.booked_on).sort();
      const gap = (Date.parse(days.at(-1)) - Date.parse(days[0])) / 86_400_000 / (days.length - 1);
      const interval = gap < 45 ? 'monthly' : gap < 135 ? 'quarterly' : gap < 270 ? 'half_year' : 'yearly';
      out.push({ pay_account: accountOf(account).number, iban: String(hits[0].iban).replace(/ /g, ''), counterparty: hits[0].counterparty || '', amount_cents: -hits[0].amount_cents,
        interval, execution_day: Number(days.at(-1).slice(8)), count: hits.length, last_on: days.at(-1) });
    }
  }
  return out;
}

/** The bookings of every account that pays → Map account id → items; what could not be read is said. */
async function bookingsFor(ids, user) {
  const bookings = new Map(); const failed = [];
  for (const id of ids) {
    const { iban, number } = one('SELECT iban, number FROM bank_account WHERE id = ?', id);
    try {
      const out = await apps.get('finance', `/bookings?iban=${iban}&from=${addDays(today(), -400)}&to=${today()}`, user);
      if (!Array.isArray(out.items)) throw fail('BH Finanzen antwortet nicht wie erwartet', 502);
      bookings.set(id, out.items);
    } catch (e) { failed.push({ account: number, message: e.message }); }
  }
  return { bookings, failed };
}

/** Running orders with one pay account and one receiver are checked against the bookings together → Map order id → notices */
function booked(bookings) {
  const groups_ = new Map();
  for (const o of chains().map((c) => orderAt(c, today())).filter(Boolean)) {
    const iban = accountOf(o.payee_account)?.iban;
    if (iban && bookings.has(o.pay_account)) groups_.set(`${o.pay_account}|${iban}`, [...(groups_.get(`${o.pay_account}|${iban}`) || []), o]);
  }
  return new Map([...groups_.values()].flatMap((orders) => [...matchBookings(orders, accountOf(orders[0].payee_account).iban, bookings.get(orders[0].pay_account))]));
}

/** What needs a hand comes first: money still owed, then something to change at the bank, a deviation, a missing order. */
const urgency = (r) => [!!r.retroactive, r.adjust, r.mismatch, r.no_order, true].indexOf(true);

/** → { rows, suggestions, bookings_checked, bookings_message } */
async function load(user) {
  const series = allSeries();
  const found = groups(series);
  const ids = new Set([...[...series.values()].map((s) => s.pay_account), ...chains().map((c) => c.at(-1).pay_account)].filter(Boolean));
  const { bookings, failed } = await bookingsFor([...ids], user);
  const matches = booked(bookings);
  const rows = found.map((g) => rowOf(g, series, matches)).filter((r) => r.obligations.length || r.notices.length).sort((a, b) => urgency(a) - urgency(b));
  return { rows, suggestions: proposals(bookings), bookings_checked: !failed.length,
    bookings_message: failed.length ? `Buchungen konnten nicht geprüft werden: ${failed[0].message}` : '' };
}

const CHANGEABLE = ['amount_cents', 'payee_account', 'pay_account', 'interval', 'execution_day', 'valid_from'];

/** „In der Bank geändert“: confirms a new version, or records what was changed as one. Only from the browser. */
function confirm(ref, input, actor) {
  only(input, ['version', 'changed_on', ...CHANGEABLE]);
  const changed = String(input.changed_on || '');
  if (!validDay(changed)) throw fail('changed_on: Datum als JJJJ-MM-TT');
  return records.guarded(() => {
    const row = resolve('standing_order', ref);
    if (Number(input.version) !== row.version) throw fail('Jemand hat den Eintrag inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
    const given = CHANGEABLE.filter((n) => input[n] !== undefined);
    if (row.replaces && !row.confirmed_on && !given.length) return records.update('standing_order', row.number, { confirmed_on: changed, version: row.version }, actor);
    if (!given.length) throw fail('Was wurde geändert? Betrag, Konto oder Tag mit „Gültig ab“ angeben');
    if (!input.valid_from) throw fail('Gültig ab: fehlt');
    const old = records.get('standing_order', row.number);
    const kept = ['tax_notice', 'contract', 'method', 'pay_account', 'payee_account', 'amount_cents', 'interval', 'execution_day', 'first_on', 'last_on', 'bank_note'];
    const values = Object.fromEntries(kept.map((n) => [n, old[n]]).filter(([, v]) => v !== null));
    for (const name of given) values[name] = input[name];
    return records.create('standing_order', { ...values, replaces: row.number, confirmed_on: changed }, actor);
  });
}

module.exports = { load, confirm };
