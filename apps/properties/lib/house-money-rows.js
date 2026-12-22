'use strict';
/**
 * The rows of an owners' statement (Hausgeld-Einzelabrechnung). The model only copies what stands on the paper; whether it copied right is
 * computed here: each row from total, key and share, all rows together from the sums the paper prints.
 */
const { COST_TYPES, ALLOCATION_KEYS } = require('./model/masters');

const TYPES = new Map(COST_TYPES.map(([key, label, , allocatable, heating]) => [key, { label, allocatable: !!allocatable, heating: !!heating }]));
const LUMP = 'weg_operating';
const CHOICE = [...TYPES].filter(([k]) => ![LUMP, 'property_tax'].includes(k)).map(([k, t]) => `${k} (${t.label})`).join(', ');
// regular work a tenant pays, no repair; checking or service only of something technical (never the audit of the accounts)
const TECHNICAL = /aufzug|lift|brand|feuer|rauch|blitz|legionell|trinkwasser|heizung|elektr|e-check|garage|tor(?:e|anlage)?\b|anlage|gerät|pumpe|rohr|tank|technik/i;
const upkeep = (title) => !/reparatur|instand/i.test(title) && (/wartung|notruf|reinigung/i.test(title) || (/prüf|inspektion|untersuchung|service/i.test(title) && TECHNICAL.test(title)));
const EXACT = 2; // cents a row may differ: the paper rounds keys

const PROMPT = `You copy the cost table of one flat from a German owners' association statement (Hausgeld-Einzelabrechnung). Copy only what is printed, never compute or guess; unreadable values are null.
Answer with JSON only: {"rows":[{"title":"as printed","cost_type":"key","section":"allocatable|other|null","metered":false,"total":"","key":"area|mea|units|consumption|fixed|direct|null","key_share":"","key_total":"","amount":""}],"sum_allocatable":"","sum_other":"","sum_all":"","period_from":"YYYY-MM-DD","period_to":"YYYY-MM-DD"}
- smoke_detector_rent only for renting the detectors; their maintenance is other_operating.
- One entry per cost row of the flat's own table, in the printed order, also rows of 0,00. No subtotals, no prepayments, no balances, no economic plan of the next year, no § 35a table, no accounts.
- total = cost of the whole building, amount = share of this flat. Costs are positive even if the paper prints them negative; income and refunds are negative.
- Numbers as strings with a dot as decimal separator and no thousands separator.
- section: allocatable for rows under "umlagefähig" (or marked so), other for "nicht umlagefähig", null if the paper does not say.
- metered: true for the row billed by the metering company (heating, hot water, water by reading), often "lt. Abrechnung" or "Abrechn. Heizk.firma".
- key: area (m² Wohn-/Nutzfläche), mea (Miteigentumsanteile, Tausendstel), units (Einheiten, Wohnungen, Personen), consumption, fixed, direct.
- cost_type is one of: ${CHOICE}. Reserve contributions (Rücklage) are reserve, administration is management_fee, repairs are repair.
- The paper may also hold the bill of a metering company (techem, ista, Messdienst: Grundkosten, Verbrauchskosten, Zählerstände). Never copy rows from there; if there is no owners' statement, rows is empty.
- The sums are those printed for this flat; null if not printed.`;

const cents = (v) => { const n = v === null || v === undefined || v === '' ? NaN : Number(v); return Number.isFinite(n) ? Math.round(n * 100) : null; };
const real = (v) => { const n = v === null || v === undefined || v === '' ? NaN : Number(v); return Number.isFinite(n) && n >= 0 ? n : null; };
const add = (rows) => rows.reduce((s, r) => s + r.amount_cents, 0);
const euro = (c) => `${(c / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

function rowOf(r) {
  const title = String(r?.title || '').replace(/:/g, '').replace(/^\s*\d{4,7}\s+/, '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const amount = cents(r?.amount);
  if (!title || amount === null) return { bad: title || 'ohne Bezeichnung' };
  let type = TYPES.has(r.cost_type) && r.cost_type !== LUMP ? r.cost_type : 'non_allocatable';
  // "Wartungsbeträge" under "umlagefähige Kosten" is maintenance the tenant pays, no repair
  if (r.section === 'allocatable' && ((['repair', 'non_allocatable'].includes(type) && upkeep(title)) || (type === 'smoke_detector_rent' && !/miet/i.test(title)))) type = 'other_operating';
  const row = { title, cost_type: type, amount_cents: amount, metered: r.metered === true, allocatable: TYPES.get(type).allocatable && r.section !== 'other' };
  // the paper lets the tenant pay what the ordinance does not: hidden, and said
  if (r.section === 'allocatable' && !row.allocatable) row.doubt = `${title} ${euro(amount)}: im Beleg als umlagefähig geführt, nach der Betriebskostenverordnung aber nicht umlagefähig. Bleibt ausgeblendet.`;
  row.section = r.section === 'allocatable' ? 'allocatable' : r.section === 'other' ? 'other' : null;
  const total = cents(r.total); const share = real(r.key_share); const all = real(r.key_total);
  if (total !== null) row.total_cents = total;
  if (ALLOCATION_KEYS[r.key]) row.allocation_key = r.key;
  // a key that does not lead to the amount explains nothing: better none than a wrong one
  if (total !== null && share !== null && all > 0) {
    if (Math.abs(total * share / all - amount) <= EXACT) Object.assign(row, { key_share: share, key_total: all });
    else if (row.allocatable) row.doubt = `${title}: ${euro(total)} × ${share} / ${all} ergibt nicht ${euro(amount)}`;
  }
  return row;
}

/** Equal names in one table would be the same row for the reader: the second gets a number. */
function distinct(rows) {
  const seen = new Map();
  return rows.map((r) => { const n = (seen.get(r.title) || 0) + 1; seen.set(r.title, n); return n > 1 ? { ...r, title: `${r.title} (${n})` } : r; });
}

/** answer of the model → { rows, checked: the sums agree, problems: [text], period } */
function parse(answer) {
  let a;
  try { a = JSON.parse(/\{[\s\S]*\}/.exec(String(answer))[0]); } catch { a = {}; }
  const read = (Array.isArray(a.rows) ? a.rows : []).slice(0, 150).map(rowOf);
  const rows = distinct(read.filter((r) => !r.bad && r.amount_cents !== 0));
  const problems = [...read.filter((r) => r.bad).map((r) => `Zeile nicht lesbar: ${r.bad}`), ...rows.filter((r) => r.doubt).map((r) => r.doubt)];
  if (!rows.length) problems.push('Im Beleg wurde keine Kostentabelle gefunden.');
  // the paper's own sums; which of them it prints differs from administration to administration
  const paper = { all: cents(a.sum_all), allocatable: cents(a.sum_allocatable), other: cents(a.sum_other) };
  const all = add(rows); const sums = [];
  if (paper.all !== null) sums.push(['Gesamtkosten', Math.abs(paper.all), all]);
  else if (paper.allocatable !== null && paper.other !== null) sums.push(['Summe beider Teile', paper.allocatable + paper.other, all]);
  // each part of the paper against its own sum: a row in the wrong part leaves the whole sum right
  const part = (name) => add(rows.filter((r) => r.section === name));
  if (rows.every((r) => r.section)) for (const [name, printed, found] of [['Umlagefähige Kosten', paper.allocatable, part('allocatable')], ['Nicht umlagefähige Kosten', paper.other, part('other')]]) if (printed !== null) sums.push([name, printed, found]);
  const wrong = sums.filter(([, printed, found]) => Math.abs(Math.abs(printed) - Math.abs(found)) > EXACT);
  for (const [name, printed, found] of wrong) problems.push(`${name} laut Beleg ${euro(printed)}, gelesen ${euro(found)}`);
  if (rows.length && !sums.length) problems.push('Der Beleg nennt keine lesbare Summe zum Vergleichen.');
  const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  return { rows: rows.map(({ doubt, section, ...r }) => r), sum_cents: paper.all !== null ? Math.abs(paper.all) : paper.allocatable !== null && paper.other !== null ? Math.abs(paper.allocatable + paper.other) : null, checked: !problems.length, problems, period: { from: day(a.period_from), to: day(a.period_to) } };
}

module.exports = { PROMPT, parse, LUMP, TYPES };
