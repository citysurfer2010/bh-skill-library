'use strict';
/**
 * The retention for service charges that are not settled yet: which years are open and what is suggested for each.
 * A rule of the house, not of the law: always a suggestion that the person may change. Positive result = the tenant paid too little.
 */
const { all, one } = require('./db');
const { resolve } = require('./values');
const { today, addMonths } = require('./dates');
const { euro } = require('./format');
const { cancelled } = require('./model/schema-sql');

const LEAST = 15000;
const STEP = 5000;

/** The released versions that count, the latest period first. */
function released(agreementId) {
  const rows = all(`SELECT * FROM utility_statement s WHERE agreement = ? AND archived_at IS NULL AND repairs_only = 0 AND status = 'released' AND NOT ${cancelled('s')}
    ORDER BY period_to DESC, period_from DESC, revision DESC`, agreementId);
  return rows.filter((s, i) => !i || s.period_from !== rows[i - 1].period_from || s.period_to !== rows[i - 1].period_to);
}

/** Is the tenancy's part of the year settled? */
function settledYear(a, year) {
  const last = a.end_on && a.end_on < `${year}-12-31` ? a.end_on : `${year}-12-31`;
  return released(a.id).some((s) => s.period_from <= last && s.period_to >= last);
}

/** Twelve months after the end of the year (§ 556 Abs. 3 BGB). */
const deadlinePassed = (year, now = today()) => addMonths(`${year}-12-31`, 12) < now;

const sum = (sql, ...args) => one(sql, ...args).s;
const balanceOf = (id) => sum('SELECT coalesce(sum(amount), 0) AS s FROM deposit_ledger WHERE deposit = ?', id);

/** Suggestions hang on one deposit only: the one with the most money. */
function mainDeposit(agreementId) {
  return all("SELECT id FROM deposit WHERE agreement = ? AND archived_at IS NULL AND kind <> 'guarantee' ORDER BY id", agreementId)
    .map((d) => ({ id: d.id, balance: balanceOf(d.id) })).sort((x, y) => y.balance - x.balance)[0];
}

function way(highest, months, raw, amount) {
  const part = Math.round((highest * months) / 12);
  const text = highest
    ? `Höchste Nachzahlung der letzten drei Abrechnungen ${euro(highest)} × ${months}/12 = ${euro(part)}, auf 50 € aufgerundet${part <= LEAST ? ', mindestens 150 €' : ''}: ${euro(raw)}`
    : `Keine Nachzahlung in den letzten drei Abrechnungen: ${euro(raw)}`;
  return amount < raw ? `${text}; begrenzt auf ${euro(amount)} (höchstens die halbe Kaution und nur, was nach den Forderungen bleibt)` : text;
}

/** → [{ year, months, amount_cents, highest_cents, way }] for a deposit row of a tenancy with a known end. */
function forDeposit(d, now = today()) {
  const a = one('SELECT * FROM agreement WHERE id = ?', d.agreement);
  if (d.kind === 'guarantee' || !a.end_on || a.draft || ![a.utility_arrangement, a.heating_arrangement].includes('prepayment')) return [];
  const main = mainDeposit(a.id);
  if (!main || main.id !== d.id || main.balance <= 0) return [];
  const highest = Math.max(0, ...released(a.id).slice(0, 3).map((s) => s.result_cents));
  const open = all(`SELECT c.reason, c.year, c.status, c.amount_cents + coalesce((SELECT sum(amount) FROM deposit_ledger l WHERE l.claim = c.id), 0) AS open_cents
    FROM deposit_claim c JOIN deposit k ON k.id = c.deposit WHERE k.agreement = ? AND c.archived_at IS NULL AND c.status <> 'released'`, a.id);
  const total = (list) => list.reduce((s, c) => s + c.open_cents, 0);
  const offset = sum('SELECT coalesce(-sum(amount), 0) AS s FROM deposit_ledger WHERE deposit = ? AND claim IS NOT NULL', d.id);
  const half = Math.floor((main.balance + offset) / 2) - total(open.filter((c) => c.reason === 'utilities'));
  const rest = main.balance - total(open.filter((c) => c.status === 'determined' || c.reason === 'utilities'));
  let left = Math.max(0, Math.min(half, rest));
  const startYear = Number(a.start_on.slice(0, 4)); const endYear = Number(a.end_on.slice(0, 4));
  const out = [];
  for (let year = startYear; year <= Math.min(endYear, Number(now.slice(0, 4))); year += 1) {
    if (deadlinePassed(year, now) || settledYear(a, year) || open.some((c) => c.reason === 'utilities' && c.year === year)) continue;
    const from = year === startYear ? Number(a.start_on.slice(5, 7)) : 1;
    const months = (year === endYear ? Number(a.end_on.slice(5, 7)) : 12) - from + 1;
    const raw = highest ? Math.max(LEAST, Math.ceil((highest * months) / (12 * STEP)) * STEP) : LEAST;
    const amount = Math.min(raw, left);
    left -= amount;
    out.push({ year, months, amount_cents: amount, highest_cents: highest || null, way: way(highest, months, raw, amount) });
  }
  return out;
}

const suggestions = (ref) => forDeposit(resolve('deposit', ref));

module.exports = { suggestions, forDeposit, settledYear, deadlinePassed };
