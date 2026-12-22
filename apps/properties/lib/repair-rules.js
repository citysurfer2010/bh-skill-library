'use strict';
/** The clause of the agreement and what it says about one repair: limits, hard locks and rating. */
const { all, one } = require('./db');
const { days, overlap, addDays, addMonths } = require('./dates');
const { euro, date } = require('./format');
const { monthly } = require('./prorate');

const RATINGS = { clear: 'Klar abrechenbar', risk: 'Mit Risiko', not_proposed: 'Nicht vorgeschlagen' };
const inside = (day, span) => !!span && !!day && day >= span.from && day <= span.to;

/** The clause as the agreement has it, in words; only what is entered. */
function clauseText(a) {
  if (a.minor_repair_clause !== 'yes') return a.minor_repair_clause === 'no' ? 'Keine Kleinreparaturklausel vereinbart' : 'Kleinreparaturklausel nicht geprüft';
  const parts = [];
  if (a.minor_repair_cents !== null) parts.push(`je Reparatur bis ${euro(a.minor_repair_cents)}`);
  if (a.minor_repair_year_pct !== null) parts.push(`im Jahr bis ${String(a.minor_repair_year_pct).replace('.', ',')} % der Jahresnettokaltmiete`);
  if (a.minor_repair_year_cents !== null) parts.push(`im Jahr höchstens ${euro(a.minor_repair_year_cents)}`);
  return `Kleinreparaturklausel: ${parts.join(', ') || 'ohne erfasste Grenzen'}`;
}

/** The calendar year or tenancy year a repair belongs to. */
function yearWindow(a, day) {
  if (a.minor_repair_year_basis !== 'tenancy_year') return { from: `${day.slice(0, 4)}-01-01`, to: `${day.slice(0, 4)}-12-31` };
  let from = a.start_on;
  while (addMonths(from, 12) <= day) from = addMonths(from, 12);
  return { from, to: addDays(addMonths(from, 12), -1) };
}

/** The limit of a reference year, a part year by the time of the tenancy → { cents, way } (cents null: none entered). */
function yearLimit(a, window) {
  const span = overlap(window, { from: a.start_on, to: a.end_on });
  const limits = [];
  if (a.minor_repair_year_pct !== null) {
    const rent = all("SELECT amount_cents, valid_from AS \"from\", valid_to AS \"to\" FROM term WHERE agreement = ? AND kind = 'cold_rent' AND archived_at IS NULL", a.id)
      .reduce((sum, t) => { const part = span && overlap(span, t); return sum + (part ? monthly(t.amount_cents, part).cents : 0); }, 0);
    limits.push({ cents: Math.round((rent * a.minor_repair_year_pct) / 100), way: `${String(a.minor_repair_year_pct).replace('.', ',')} % von ${euro(rent)} Nettokaltmiete` });
  }
  if (a.minor_repair_year_cents !== null) {
    const part = span ? days(span.from, span.to) : 0; const whole = days(window.from, window.to);
    limits.push({ cents: Math.round((a.minor_repair_year_cents * part) / whole), way: part === whole ? euro(a.minor_repair_year_cents) : `${euro(a.minor_repair_year_cents)} × ${part} / ${whole} Tage` });
  }
  if (!limits.length) return { cents: null, way: '' };
  const low = limits.sort((x, y) => x.cents - y.cents)[0];
  return { cents: low.cents, way: `Jahresgrenze ${date(window.from)} bis ${date(window.to)}: ${low.way} = ${euro(low.cents)}` };
}

/** Why it cannot be charged at all → reasons */
function locks(a, item, day, amount, billed) {
  const out = [];
  if (!item.document_ref) out.push('Keine Rechnung hinterlegt');
  if (!(item.paid_on && item.paid_by === 'owner' && (item.booking_ref || item.payment_ref))) out.push('Zahlung durch uns nicht belegt');
  if (!day) out.push('Datum der Reparatur fehlt');
  else if (!inside(day, { from: a.start_on, to: a.end_on || '9999-12-31' })) out.push('Außerhalb der Mietzeit dieses Mieters');
  if (billed) out.push(`Schon abgerechnet (${billed})`);
  const offset = item.document_ref && one(`SELECT 1 FROM deposit_claim c JOIN deposit k ON k.id = c.deposit JOIN deposit_ledger l ON l.claim = c.id WHERE k.agreement = ? AND c.document_ref = ? AND c.archived_at IS NULL`, a.id, item.document_ref);
  if (amount <= 0 || offset || item.cost_bearer === 'insurance' || item.paid_by === 'insurance') out.push('Schaden schon erstattet (Versicherung oder Kaution)');
  return out;
}

/** Classification and the reasons in one sentence; nothing here locks. */
function rate(a, item, amount, used, limit) {
  const no = []; const risk = [];
  if (item.work_kind === 'replacement') no.push('Austausch oder Neuanschaffung ist keine Kleinreparatur');
  if (item.work_kind === 'maintenance') no.push('Wartung ohne Umlagevereinbarung');
  if (item.location === 'common') no.push('Schaden am Gemeinschaftseigentum');
  if (a.minor_repair_clause !== 'yes') risk.push(clauseText(a));
  else {
    if (a.minor_repair_cents === null) risk.push('Einzelgrenze nicht erfasst');
    else if (a.minor_repair_cents === 0) risk.push('Einzelgrenze im Vertrag ist 0,00 €');
    else if (amount > a.minor_repair_cents) risk.push(`Über der Einzelgrenze von ${euro(a.minor_repair_cents)}`);
    if (limit.cents === null) risk.push('Jahresgrenze nicht erfasst');
    else if (limit.cents === 0) risk.push('Jahresgrenze ist 0,00 €');
    else if (used + amount > limit.cents) risk.push(`Über der Jahresgrenze von ${euro(limit.cents)}, schon belegt ${euro(used)}`);
  }
  if (!item.work_kind) risk.push('Art der Arbeit nicht erfasst');
  if (item.work_kind === 'tenant_damage') risk.push('Schaden durch den Mieter hat einen eigenen Rechtsgrund');
  if (item.frequent_use !== 'yes') risk.push(item.frequent_use === 'no' ? 'Kein häufiger Zugriff des Mieters' : 'Häufiger Zugriff des Mieters unklar');
  const rating = no.length ? 'not_proposed' : risk.length ? 'risk' : 'clear';
  return { rating, hint: `${[...no, ...risk].join('; ') || 'Alle Prüfungen erfüllt'}.` };
}

module.exports = { clauseText, yearWindow, yearLimit, locks, rate, inside, RATINGS };
