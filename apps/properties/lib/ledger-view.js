'use strict';
/** What the page and the tools read: one account with its postings and months, and the list of all accounts. */
const { all, one } = require('./db');
const { only, yes } = require('./values');
const { today, days } = require('./dates');
const page = require('./page');
const events = require('./events');
const { fail } = require('./errors');
const { euro } = require('./format');
const soll = require('./ledger-soll');
const { stateOf } = require('./ledger-state');
const { monthsOf, advancesOf, unplacedOf } = require('./ledger-months');
const { noticesOf } = require('./ledger-notices');
const cal = require('./ledger-calendar');
const { KINDS, numberOf, refOf, counter, orphans, agreementOf, ledgerAgreements, settingsOf, isSetUp, tenantsOf, unitLabel } = require('./ledger-common');

const METHODS = { bank: 'Bankbuchung', platform: 'Plattform', cash: 'Bar', transfer: 'Überweisung' };

/** Postings in the order of their date with the balance after each; positive = the tenant owes. */
function entriesOf(a, state, reversed) {
  const lost = new Set(reversed ? orphans(a).map((i) => i.id) : []);
  const rows = reversed ? all('SELECT * FROM ledger_item WHERE agreement = ? ORDER BY date, id', a.id).filter(counter(a)).filter((i) => !lost.has(i.id)) : state.items;
  const taken = new Set(rows.filter((r) => r.reverses).map((r) => r.reverses));
  const open = new Map();
  for (const c of state.claims) open.set(c.ref, (open.get(c.ref) || 0) + c.open);
  const items = rows.map((i) => {
    const live = !i.reverses && !taken.has(i.id);
    const flags = state.flags.get(refOf(i)) || {};
    return { type: i.class, number: numberOf('item', i.id), date: i.date, due_on: i.due_on, month: i.month, kind: i.kind, label: KINDS[i.kind], text: i.text, source: i.source,
      debit_cents: i.amount_cents > 0 ? i.amount_cents : 0, credit_cents: i.amount_cents < 0 ? -i.amount_cents : 0, open_cents: live && i.amount_cents > 0 ? open.get(refOf(i)) || 0 : null,
      share_days: i.share_days, month_days: i.month_days, booking: numberOf('booking', i.booking), reason: i.reason, reversed: taken.has(i.id), reversal: !!i.reverses, created_by: i.created_by, created_at: i.created_at,
      no_auto: live ? flags.no_auto || null : null, no_overdue: live ? flags.no_overdue || null : null, order: 0 };
  });
  const payments = state.shares.map((s) => {
    const incoming = s.payment_cents > 0;
    return { type: 'payment', number: numberOf('payment', s.payment), date: s.booked_on, label: incoming ? 'Zahlung' : 'Auszahlung', method: s.method, how: s.how,
      total_cents: Math.abs(s.payment_cents), text: [METHODS[s.method], s.counterparty, s.payment_text].filter(Boolean).join(' · '), debit_cents: incoming ? 0 : s.amount_cents, credit_cents: incoming ? s.amount_cents : 0, order: 1 };
  });
  let balance = 0;
  return [...items, ...payments].sort((x, y) => x.date.localeCompare(y.date) || x.order - y.order).map(({ order, ...e }) => {
    balance += e.debit_cents - e.credit_cents;
    return { ...e, balance_cents: balance };
  });
}

function summaryOf(state, now) {
  const last = state.shares.filter((s) => s.payment_cents > 0).at(-1);
  return { balance_cents: state.balance, due_cents: state.due_cents, overdue_cents: state.overdue_cents, credit_cents: state.unapplied,
    // the oldest open month counts every open claim; the days count only what is overdue
    oldest_open_month: state.open.map((c) => c.month).sort()[0] || null, days_overdue: state.oldest ? days(state.oldest.due, now) - 1 : 0,
    last_payment: last ? { date: last.booked_on, amount_cents: last.payment_cents } : null };
}

const addressOf = (a) => {
  const b = one('SELECT b.street, b.house_no FROM agreement_unit au JOIN unit u ON u.id = au.unit JOIN building b ON b.id = u.building WHERE au.agreement = ? AND au.archived_at IS NULL ORDER BY au.id', a.id);
  return b ? `${b.street} ${b.house_no || ''}`.trim() : '';
};
/** What a month costs today (before the begin: the first month, after the end: the last). */
function rentOf(a, now) {
  const day = a.start_on > now ? a.start_on : a.end_on && a.end_on < now ? a.end_on : now;
  return soll.monthRows(a, cal.monthOf(day)).rows.reduce((s, r) => s + r.amount_cents, 0);
}
const headOf = (a, now) => ({ agreement: a.number, tenants: tenantsOf(a), unit: unitLabel(a), address: addressOf(a), start_on: a.start_on, end_on: a.end_on, rent_cents: rentOf(a, now), setup: isSetUp(a) });

/** Money waiting for this account comes first; then „nothing arrived by the 10th“ would be wrong. */
function withWaiting(a, head, state, now) {
  const notices = noticesOf(a, state, now);
  const waiting = head.setup ? require('./ledger-assign').waitingFor(a.number) : { count: 0, cents: 0 };
  if (!waiting.count) return notices;
  const text = `${waiting.count === 1 ? 'Eine Zahlung' : `${waiting.count} Zahlungen`} über ${waiting.count === 1 ? '' : 'zusammen '}${euro(waiting.cents)} ${waiting.count === 1 ? 'wartet' : 'warten'} auf Zuordnung.`;
  return [{ severity: 'warning', code: 'waiting_payments', count: waiting.count, text }, ...notices.filter((n) => n.code !== 'nothing_by_tenth')];
}

/** The one word an account is in. */
function stateLabel(setup, state) {
  if (!setup) return 'Noch nicht eingerichtet';
  if (state.overdue_cents > 0) return 'Rückstand';
  if (state.balance < 0) return 'Guthaben';
  if (!state.balance) return 'Ausgeglichen';
  return state.open.some((c) => c.instalment) ? 'Ratenplan' : 'Offen';
}

const bookingsOf = (a) => all('SELECT * FROM ledger_booking WHERE agreement = ? ORDER BY id DESC', a.id).map((b) => ({ number: numberOf('booking', b.id), type: b.type, label: KINDS[b.type] || 'Ratenplan', booked_on: b.booked_on, due_on: b.due_on,
  amount_cents: b.amount_cents, text: b.text, reason: b.reason, document_ref: b.document_ref, case_ref: b.case_ref, details: JSON.parse(b.data), created_by: b.created_by, cancelled_at: b.cancelled_at, cancel_reason: b.cancel_reason }));

const history = (a) => events.list([['ledger', a.id]], 50).map((e) => ({ at: e.at, by: e.actor_name, via: e.via, action: e.field, detail: e.new_value }));

function account(ref, query = {}) {
  only(query, ['include_reversed']);
  const a = agreementOf(ref);
  const now = today();
  const state = stateOf(a, now);
  const head = headOf(a, now);
  return { ...head, state_label: stateLabel(head.setup, state), settings: settingsOf(a), summary: summaryOf(state, now), notices: withWaiting(a, head, state, now), unplaced: unplacedOf(state), entries: entriesOf(a, state, yes(query.include_reversed)),
    open: state.open.map((c) => ({ item: c.number, kind: c.kind, label: KINDS[c.kind] || 'Auszahlung', month: c.month, due_on: c.due, open_cents: c.open, overdue: c.overdue, instalment: !!c.instalment })),
    months: monthsOf(state, now), advances: advancesOf(state), preview: a.draft || a.archived_at || !head.setup ? [] : soll.preview(a, now), bookings: bookingsOf(a), history: history(a) };
}

const VIEWS = [['all', 'Alle', () => true], ['arrears', 'Im Rückstand', (r) => r.overdue_cents > 0], ['credit', 'Guthaben', (r) => r.balance_cents < 0], ['notices', 'Mit Hinweis', (r) => r.notices.length > 0]];

function list(query = {}) {
  only(query, ['view', 'q', 'limit']);
  const view = String(query.view || 'all');
  const chosen = VIEWS.find(([key]) => key === view);
  if (!chosen) throw fail(`Unbekannte Ansicht: ${view}`);
  const now = today();
  const words = String(query.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const rows = ledgerAgreements().map((a) => {
    const state = stateOf(a, now);
    const head = headOf(a, now);
    return { ...head, state_label: stateLabel(head.setup, state), ...summaryOf(state, now), notices: noticesOf(a, state, now) };
  }).filter((r) => words.every((w) => `${r.agreement} ${r.tenants.join(' ')} ${r.unit} ${r.address}`.toLowerCase().includes(w)))
    // running tenancies, and ended ones as long as money is open; a search finds every one
    .filter((r) => words.length || !r.end_on || r.end_on >= now || r.balance_cents !== 0)
    .sort((x, y) => y.overdue_cents - x.overdue_cents || y.setup - x.setup || x.agreement.localeCompare(y.agreement));
  const shown = rows.filter(chosen[2]);
  const sum = (key) => shown.reduce((s, r) => s + r[key], 0);
  return { list: 'ledger', view, views: VIEWS.map(([key, label, test]) => ({ key, label, count: rows.filter(test).length })),
    summary: { balance_cents: sum('balance_cents'), overdue_cents: sum('overdue_cents'), unassigned: require('./ledger-assign').unassignedCount() }, ...page(shown, query.limit) };
}

module.exports = { account, list };
