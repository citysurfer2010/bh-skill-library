'use strict';
/** Lists of the agreements and of their service charge settlements per year. */
const { all, one } = require('./db');
const { today, addMonths, agreementStatus, uncovered, overlap } = require('./dates');
const { dayOf, rentDay, tenantsOn, unitsOf } = require('./computed');
const { present } = require('./present');
const { fail } = require('./errors');
const utility = require('./utility');
const { depositsOf } = require('./dossier-deposit');
const { cancelled } = require('./model/schema-sql');

const live = () => all('SELECT * FROM agreement WHERE archived_at IS NULL ORDER BY start_on DESC, id DESC');

/** Who and what: tenants and units of an agreement, as every row shows them. */
function parties(a, on) {
  const tenants = tenantsOn(a.id, on);
  const units = unitsOf(a, on);
  const b = units[0] && one('SELECT * FROM building WHERE id = ?', units[0].building);
  return { tenants, units: units.map((u) => ({ number: u.number, unit_no: u.unit_no, role: u.au_role })), units_text: units.map((u) => u.unit_no).join(', '), address: b ? `${b.street} ${b.house_no || ''}`.trim() : '' };
}

function agreementRow(a, now) {
  const on = rentDay(a, now);
  const record = present('agreement', a);
  const terms = all('SELECT kind, amount_cents FROM term WHERE agreement = ? AND archived_at IS NULL AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)', a.id, on, on);
  const sum = (kinds) => { const hit = terms.filter((t) => kinds.includes(t.kind)); return hit.length ? hit.reduce((s, t) => s + t.amount_cents, 0) : null; };
  const change = one("SELECT max(valid_from) AS d FROM term WHERE agreement = ? AND kind = 'cold_rent' AND archived_at IS NULL AND valid_from > ? AND valid_from <= ?", a.id, a.start_on, now).d;
  const held = depositsOf([a.id]).map((d) => present('deposit', d));
  const total = (key, list = held) => (held.length ? list.reduce((s, d) => s + d[key], 0) : null);
  const money = held.filter((d) => d.kind !== 'guarantee');
  return { number: a.number, ...parties(a, dayOf(a, now)), start_on: a.start_on, end_on: a.end_on, terminated_on: a.terminated_on, draft: !!a.draft, status_label: agreementStatus(a, now),
    fixed_term: record.fixed_term, cold_rent_cents: sum(['cold_rent']), advance_cents: sum(['service_advance', 'heating_advance']), total_rent_cents: record.total_rent_cents,
    no_deposit: !!a.no_deposit, deposit_target_cents: total('target_cents'), deposit_received_cents: total('received_cents'), deposit_balance_cents: total('balance_cents', money),
    deposit_guarantee_cents: total('balance_cents', held.filter((d) => d.kind === 'guarantee')), last_rent_change_on: change };
}

const over = (r) => !!r.end_on && r.end_on < today();
const fixed = (r) => !r.draft && !over(r);
const agreements = {
  views: [['running', 'Aktiv', (r) => fixed(r) && r.start_on <= today()], ['upcoming', 'Noch nicht begonnen', (r) => fixed(r) && r.start_on > today()],
    ['terminated', 'Gekündigt', (r) => fixed(r) && !!r.terminated_on], ['fixed_term', 'Befristet', (r) => fixed(r) && r.fixed_term],
    ['ended', 'Beendet', (r) => !r.draft && over(r)], ['all', 'Alle', () => true]],
  load: () => ({ rows: live().map((a) => agreementRow(a, today())) }),
  text: (r) => [r.number, r.tenants, r.units_text, r.address].join(' '),
};

// done only with the receipt: until then a released statement still runs against its deadline
const STATES = { missing: 'Unterlagen fehlen', ready: 'Bereit', draft: 'Entwurf', released: 'Freigegeben', done: 'Erledigt' };

const parkingWithoutAdvance = (a) => !one(`SELECT 1 FROM agreement_unit au JOIN unit u ON u.id = au.unit WHERE au.agreement = ? AND au.archived_at IS NULL AND u.kind IN ('flat', 'commercial')`, a.id)
  && !!one('SELECT 1 FROM agreement_unit WHERE agreement = ? AND archived_at IS NULL', a.id)
  && !one("SELECT 1 FROM term WHERE agreement = ? AND archived_at IS NULL AND kind IN ('service_advance', 'heating_advance')", a.id);

/**
 * The periods of a year: every stored statement reaching into it (a storno leaves nothing) and every part of the
 * tenancy in that year which none of them covers. Without a statement the calendar year is the period.
 */
function periodsOf(a, year) {
  const span = { from: `${year}-01-01`, to: `${year}-12-31` };
  const rows = all(`SELECT * FROM utility_statement s WHERE agreement = ? AND archived_at IS NULL AND repairs_only = 0 AND period_from <= ? AND period_to >= ? AND NOT ${cancelled('s')}
    ORDER BY period_from, period_to, revision DESC`, a.id, span.to, span.from);
  const stored = rows.filter((s, i) => !i || s.period_from !== rows[i - 1].period_from || s.period_to !== rows[i - 1].period_to);
  // a flat rate or an all inclusive rent is not settled, nor a parking space on its own without advances: only what was stored stays in sight.
  // Where nobody has said how heating is settled, the row asks for it.
  const settles = a.utility_arrangement === 'prepayment' || a.heating_arrangement === 'prepayment' || !a.heating_arrangement;
  if (!settles || parkingWithoutAdvance(a)) return stored.map((s) => ({ from: s.period_from, to: s.period_to, stored: s, open_part: false }));
  if (!stored.length) return [{ ...span, stored: null, open_part: false }];
  const gaps = uncovered(stored.map((s) => ({ from: s.period_from, to: s.period_to })), span).filter((g) => overlap(g, { from: a.start_on, to: a.end_on }));
  return [...stored.map((s) => ({ from: s.period_from, to: s.period_to, stored: s, open_part: false })), ...gaps.map((g) => ({ ...g, stored: null, open_part: true }))]
    .sort((x, y) => x.from.localeCompare(y.from));
}

function statementRow(a, year, { from, to, stored, open_part }, index, now) {
  let state; let result = null; let reasons = []; let notes = [];
  if (stored) { state = stored.status !== 'released' ? 'draft' : stored.received_on ? 'done' : 'released'; result = stored.result_cents; } else {
    // correct=1: after a storno the period is computed anew
    const p = utility.preview(a.number, { period_from: from, period_to: to, correct: 1 });
    reasons = p.documents;
    state = reasons.length ? 'missing' : 'ready';
    result = state === 'ready' ? p.result_cents : null;
    notes = p.notices.filter((n) => n.severity === 'blocking' && !reasons.includes(n.text)).map((n) => n.text);
  }
  if (open_part) notes.unshift('Dieser Teil des Jahres ist noch nicht abgerechnet.');
  // twelve months after the end of the period (§ 556 Abs. 3 BGB), staying at the month end
  const deadline = addMonths(to, 12);
  const on = a.end_on && a.end_on < to ? a.end_on : to;
  return { number: `${a.number}/${year}${index ? `/${index + 1}` : ''}`, agreement: a.number, year, ...parties(a, on), period_from: from, period_to: to, open_part,
    state, state_label: STATES[state], reasons, notes, statement: stored?.number || null, sent: !!stored?.sent_on, result_cents: result, deadline, overdue: state !== 'done' && deadline < now };
}

function yearOf(query) {
  const year = query.year === undefined || query.year === '' ? Number(today().slice(0, 4)) - 1 : Number(query.year);
  if (!Number.isInteger(year) || year < 1900 || year > 2199) throw fail('Jahr als JJJJ');
  return year;
}

const statements = {
  views: [['all', 'Alle', () => true], ...Object.entries(STATES).map(([key, label]) => [key, label, (r) => r.state === key])],
  params: ['year'],
  load: (query) => {
    const year = yearOf(query);
    const running = live().filter((a) => !a.draft && a.start_on <= `${year}-12-31` && (!a.end_on || a.end_on >= `${year}-01-01`));
    return { year, rows: running.flatMap((a) => periodsOf(a, year).map((p, i) => statementRow(a, year, p, i, today()))) };
  },
  text: (r) => [r.agreement, r.tenants, r.units_text, r.address, r.statement].join(' '),
};

module.exports = { agreements, statements };
