'use strict';
/**
 * Which cost lines of a statement are heating or hot water. A stored line carries no such mark, so the one answer is here:
 * the labels the statement writes (and how the CO2 line names its cost), the cost type of the entry behind the line, and the words.
 */
const { partsOf } = require('./utility-items');

const CO2 = 'CO2-Anteil Vermieter';
/** The two labels of a unit's cost line and of the landlord's CO2 share of it, as the statement writes them. */
const costLabel = (unit, part) => `${unit}: ${part}`;
const co2Label = (unit, part) => `${unit}: ${CO2} (${part})`;
const CO2_OF = new RegExp(`^(.*): ${CO2} \\((.*)\\)$`);
const WORDS = /heiz|warmwasser|fernwärme/i;

/** Which receipt a line of the calculation comes from: found again by its label and the amount of the paper. */
function sourcesOf(data, notices, period) {
  const out = [];
  const add = (label, base, ref, heating, item = null) => out.push({ label, base_cents: base, document_ref: ref || null, heating: !!heating, item });
  for (const i of data.items) {
    const unit = data.units.find((u) => u.unit === i.unit);
    if (!unit) continue;
    // as entered and split into heating and hot water: the calculation uses one of both
    for (const part of [...partsOf(i, null, { heating: null, hot: null }, [], ''), ...partsOf(i, 'degree_days', { heating: null, hot: null }, [], '')]) {
      add(costLabel(unit.label, part.label), part.amount, i.document_ref || i.statement_ref, i.heating, i.number);
      if (part.co2) add(co2Label(unit.label, part.label), -part.co2, i.document_ref || i.statement_ref, true, i.number);
    }
  }
  for (const n of notices) {
    const unit = data.units.find((u) => u.unit === n.unit);
    for (let year = Number(period.from.slice(0, 4)); unit && year <= Number(period.to.slice(0, 4)); year += 1) add(`${unit.label}: Grundsteuer ${year}`, n.annual_cents, n.document_ref, false);
  }
  return out;
}

const sourceKey = (label, base) => `${label}|${base}`;

/** lines: stored utility lines; sources: sourcesOf of the same entries → Set of the heating cost and CO2 lines */
function heatingLines(lines, sources = []) {
  const named = new Set(lines.filter((l) => l.kind === 'co2').map((l) => CO2_OF.exec(l.label)).filter(Boolean).map((m) => costLabel(m[1], m[2])));
  const typed = new Set(sources.filter((s) => s.heating).map((s) => sourceKey(s.label, s.base_cents)));
  const heats = (l) => l.kind === 'heating' || l.kind === 'co2'
    || (l.kind === 'cost' && (named.has(l.label) || typed.has(sourceKey(l.label, l.base_cents)) || WORDS.test(l.label.replace(/^[^:]*: /, ''))));
  return new Set(lines.filter(heats));
}

module.exports = { costLabel, co2Label, sourcesOf, heatingLines };
