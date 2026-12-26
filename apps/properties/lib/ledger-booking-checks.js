'use strict';
/** What a booking type asks for beyond the common fields. Each returns { amount?, ref_key?, data } (reduction and instalments: the data). */
const { all, one } = require('./db');
const { yes } = require('./values');
const { today } = require('./dates');
const { euro } = require('./format');
const { fail } = require('./errors');
const rules = require('./repair-rules');
const cal = require('./ledger-calendar');
const soll = require('./ledger-soll');
const statements = require('./ledger-statements');
const { stateOf } = require('./ledger-state');
const f = require('./ledger-input');
const { numberOf, itemOf, refOf } = require('./ledger-common');

const FAR = '9999-12-31';
const HELD = ['statement_no_receipt', 'statement_not_sent', 'statement_late', 'statement_in_opening'];

function utility(a, input) {
  const year = Number(input.year);
  if (!Number.isInteger(year) || year < 2000 || year > Number(today().slice(0, 4))) throw fail('Jahr: fehlt oder ungültig');
  if (one("SELECT 1 FROM utility_statement WHERE agreement = ? AND status = 'released' AND archived_at IS NULL AND substr(period_to, 1, 4) = ?", a.id, String(year))) {
    // by hand only what the run does not book (held back, or moved into the opening balance), and then with a reason
    if (!statements.due(a).notices.some((n) => n.year === year && HELD.includes(n.code))) {
      throw fail(`Für ${year} gibt es eine freigegebene Abrechnung in der App; sie wird von selbst gebucht`, 409);
    }
    if (!f.words(input.reason)) throw fail('Grund: fehlt (die Abrechnung wird nicht von selbst gebucht)');
  }
  const ref_key = `y:${a.id}:${year}`;
  if (one('SELECT 1 FROM ledger_booking WHERE ref_key = ? AND cancelled_at IS NULL', ref_key)) throw fail(`Die Nebenkosten ${year} sind für dieses Mietverhältnis schon gebucht`, 409);
  return { ref_key, data: { year } };
}

/** Confirms the proposed credit for unpaid advances that sit in the opening balance. */
function openingOffset(a, input) {
  const year = Number(input.year);
  const open = statements.due(a).opening.get(year) || 0;
  if (!open) throw fail('Für dieses Jahr ist keine Gutschrift gegen den Anfangssaldo vorgeschlagen', 409);
  const amount = f.cents(input.amount_cents, 'Betrag', { optional: true }) ?? open;
  if (amount > open) throw fail(`Höchstens ${euro(open)} wie vorgeschlagen`);
  const ref_key = `p:${a.id}:${year}`;
  if (one('SELECT 1 FROM ledger_booking WHERE ref_key = ? AND cancelled_at IS NULL', ref_key)) throw fail('Die Gutschrift für dieses Jahr ist schon gebucht', 409);
  return { amount, ref_key, parent_slot: `o:${a.id}`, data: { year } };
}

/** A small repair the tenant bears: the clause and its limits warn, a reason overrules (lib/repair-rules). */
function smallRepair(a, input, row) {
  if (!row.document_ref && !row.case_ref) throw fail('Beleg (Rechnung) oder Vorgang angeben');
  const amount = f.cents(input.amount_cents, 'Betrag');
  if (row.case_ref && one("SELECT 1 FROM repair_decision WHERE agreement = ? AND case_ref = ? AND decision = 'accepted' AND archived_at IS NULL", a.id, row.case_ref)) {
    throw fail(`Der Vorgang ${row.case_ref} ist schon in der Nebenkostenabrechnung übernommen`, 409);
  }
  const warnings = [];
  if (a.minor_repair_clause !== 'yes') warnings.push(rules.clauseText(a));
  else {
    if (a.minor_repair_cents === null) warnings.push('Einzelgrenze nicht erfasst');
    else if (amount > a.minor_repair_cents) warnings.push(`Über der Einzelgrenze von ${euro(a.minor_repair_cents)}`);
    const window = rules.yearWindow(a, row.booked_on);
    const limit = rules.yearLimit(a, window).cents;
    const used = one(`SELECT coalesce((SELECT sum(amount_cents) FROM ledger_booking WHERE agreement = ?1 AND type = 'small_repair' AND cancelled_at IS NULL AND booked_on BETWEEN ?2 AND ?3), 0)
      + coalesce((SELECT sum(amount_cents) FROM repair_decision WHERE agreement = ?1 AND decision = 'accepted' AND archived_at IS NULL AND done_on BETWEEN ?2 AND ?3), 0) AS s`, a.id, window.from, window.to).s;
    if (limit === null) warnings.push('Jahresgrenze nicht erfasst');
    else if (used + amount > limit) warnings.push(`Über der Jahresgrenze von ${euro(limit)}, schon belegt ${euro(used)}`);
  }
  const override = f.words(input.override_reason);
  if (warnings.length && !override) throw fail(`${warnings.join('; ')}. Zum Buchen trotzdem den Grund angeben.`, 409, { code: 'repair_warning' });
  return { amount, data: { warnings, override_reason: override } };
}

function depositOffset(a, input) {
  const m = one(`SELECT m.* FROM deposit_movement m JOIN deposit d ON d.id = m.deposit WHERE d.agreement = ? AND m.number = ? AND m.kind IN ('offset', 'guarantee_call') AND m.reverses IS NULL
    AND NOT EXISTS (SELECT 1 FROM deposit_movement r WHERE r.reverses = m.id)`, a.id, String(input.movement || '').toUpperCase());
  if (!m) throw fail('Verrechnung im Kautionskonto (KB-…) dieses Mietverhältnisses angeben; erst dort buchen', 404);
  const amount = f.cents(input.amount_cents, 'Betrag', { optional: true }) ?? m.amount_cents;
  if (amount > m.amount_cents) throw fail(`Höchstens ${euro(m.amount_cents)} wie im Kautionskonto`);
  const ref_key = `k:${m.id}`;
  if (one('SELECT 1 FROM ledger_booking WHERE ref_key = ? AND cancelled_at IS NULL', ref_key)) throw fail(`Die Verrechnung ${m.number} ist im Mieterkonto schon gebucht`, 409);
  return { amount, ref_key, data: { movement: m.number, movement_id: m.id } };
}

function openOf(a, item) {
  return stateOf(a).claims.filter((c) => c.ref === refOf(item)).reduce((s, c) => s + c.open, 0);
}

function waiver(a, input, row) {
  if (!row.reason) throw fail('Grund: fehlt');
  if (!input.item) return {};
  const open = openOf(a, itemOf(a, input.item));
  const amount = f.cents(input.amount_cents, 'Betrag', { optional: true }) ?? open;
  if (!amount || amount > open) throw fail(`Erlassen lässt sich höchstens, was offen ist (${euro(open)})`);
  return { amount, data: { item: input.item } };
}

function reduction(a, input, row) {
  if (!row.reason) throw fail('Grund: fehlt');
  const from = f.day(input.from, 'Von'); const to = f.day(input.to, 'Bis');
  if (!from) throw fail('Von: fehlt');
  if (to && to < from) throw fail('Bis: vor Von');
  const monthly = f.cents(input.monthly_cents, 'Betrag je Monat', { optional: true });
  const percent = f.given(input.percent) ? Number(input.percent) : null;
  if ((monthly === null) === (percent === null)) throw fail('Entweder Betrag je Monat oder Prozent angeben');
  if (percent !== null && !(percent > 0 && percent <= 100 && Number.isInteger(Math.round(percent * 100)))) throw fail('Prozent: mehr als 0 bis 100');
  const terms = soll.termsOf(a);
  const hits = (x, y) => x <= (to || FAR) && (y || FAR) >= from;
  if (terms.some((t) => t.kind === 'reduction' && hits(t.valid_from, t.valid_to))) throw fail('In diesem Zeitraum gibt es schon eine Mietposition „Mietminderung“', 409);
  const others = soll.reductionsOf(a).filter((r) => hits(r.from, r.to));
  const override = f.words(input.override_reason);
  if (others.length && !override) {
    throw fail('In diesem Zeitraum ist schon eine Mietminderung erfasst. Zum Buchen trotzdem den Grund angeben.', 409, { code: 'reduction_overlap' });
  }
  atMostAll(a, terms, [...others, { from, to, percent, monthly_cents: monthly }], from);
  return { from, to, monthly_cents: monthly, percent, disputed: yes(input.disputed), override_reason: override };
}

/** All reductions of a day together never take more than the gross rent; checked at every day one of them begins. */
function atMostAll(a, terms, list, from) {
  for (const day of [from, ...list.map((r) => r.from).filter((d) => d > from)]) {
    const on = day < a.start_on ? a.start_on : day;
    const gross = soll.agreedOn(terms.filter((t) => soll.GROSS.includes(t.kind)), on);
    if (!gross) continue;
    const share = list.filter((r) => r.from <= day && (r.to || FAR) >= day).reduce((s, r) => s + (r.percent ?? (r.monthly_cents * 100) / gross), 0);
    if (share > 100.001) throw fail(`Alle Minderungen zusammen wären mehr als 100 % der Miete (${euro(gross)})`, 409);
  }
}

/** The open amount of one claim in instalments; the sum stays the same. */
function installments(a, input) {
  const item = itemOf(a, input.item);
  const ref = refOf(item);
  const open = openOf(a, item);
  if (!open) throw fail('Dieser Posten ist nicht offen', 409);
  if (all("SELECT data FROM ledger_booking WHERE agreement = ? AND type = 'installments' AND cancelled_at IS NULL", a.id).some((b) => JSON.parse(b.data).ref === ref)) {
    throw fail('Für diesen Posten gibt es schon einen Ratenplan; erst stornieren', 409);
  }
  let parts;
  if (Array.isArray(input.parts)) parts = input.parts.map((p) => ({ due_on: f.day(p?.due_on, 'Rate: fällig am'), amount_cents: f.cents(p?.amount_cents, 'Rate: Betrag') }));
  else {
    const each = f.cents(input.installment_cents, 'Ratenhöhe'); const first = f.day(input.first_due_on, 'Erste Rate am');
    if (!first) throw fail('Erste Rate am: fehlt');
    const count = Math.ceil(open / each);
    if (count > 120) throw fail('Höchstens 120 Raten');
    parts = Array.from({ length: count }, (_, i) => {
      const month = cal.nextMonth(cal.monthOf(first), i);
      const day = `${month}-${first.slice(8)}`;
      return { due_on: day > cal.endOf(month) ? cal.endOf(month) : day, amount_cents: Math.min(each, open - i * each) };
    });
  }
  if (!parts.length || parts.some((p) => !p.due_on)) throw fail('Jede Rate braucht Betrag und Fälligkeit');
  const sum = parts.reduce((s, p) => s + p.amount_cents, 0);
  if (sum !== open) throw fail(`Die Raten ergeben ${euro(sum)}, offen sind ${euro(open)}`);
  return { ref, item: numberOf('item', item.id), parts };
}

const checks = { utility_back: utility, utility_credit: utility, small_repair: smallRepair, deposit_offset: depositOffset, opening_offset: openingOffset, waiver, reduction, installments };

module.exports = { checks };
