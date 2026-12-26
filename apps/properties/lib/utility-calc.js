'use strict';
/**
 * Preview of the service charge settlement, a pure calculation in whole cents. Positive result = the tenant pays, negative = credit.
 * Costs count by days of the tenancy in the billing period, property tax by days of each calendar year, advances by month.
 * Heating of a part year follows the chosen method (reading, degree days or days); CO2 is deducted in the ratio of its heating costs.
 * Every line carries its way of calculation. Rounding is commercial (half away from zero), once per line.
 * Operating and heating costs are settled only where prepayments are agreed; a flat rate or all inclusive rent is never recalculated.
 */
const { days, overlap, uncovered } = require('./dates');
const { degreeWeight, permille } = require('./heating');
const { euro, date } = require('./format');
const interim = require('./interim');
const { share, monthly } = require('./prorate');
const { costLabel, co2Label } = require('./heating-lines');
const { keyOfItem, itemProblem, partsOf } = require('./utility-items');
const { sourcesOf, oneSource, sourceChoice, missingCosts } = require('./utility-checks');

const ADVANCES = { service_advance: 'Betriebskosten-Vorauszahlung', heating_advance: 'Heizkosten-Vorauszahlung' };
const TERMS = { cold_rent: 'Kaltmiete', ...ADVANCES };
const SIDE = { service_advance: 'operating', heating_advance: 'heating' };
const NOT_SETTLED = 'Als Pauschale bzw. Inklusivmiete vereinbart: Betriebs- und Heizkosten werden nicht abgerechnet.';

/**
 * input: { period: {from,to}, agreement: {from,to}, units: [{ unit, label, from, to }], statements: [{ unit, from, to, status }],
 *   items: [{ unit, label, cost_type, source, heating, allocatable, amount_cents, heating_part_cents, co2_landlord_cents, co2_deducted }],
 *   notices: [{ unit, from, to, annual_cents }], terms: [{ kind, amount_cents, from, to }], degree_days: [{ from_month, to_month, permille }],
 *   heating_method, heating_override, hot_water_override, cold_water_override, heating_override_co2_deducted, paid_override,
 *   settle: { operating, heating }, exclusions: [{ cost_type, label, reason }], heating_source: weg|meter|own }
 * → lines, totals, warnings, blockers (reasons that forbid a release), invalid (blockers that also forbid saving) and
 * missing_costs (blockers a person may overrule with a reason)
 */
function calculate(input) {
  const { period } = input;
  const periodDays = days(period.from, period.to);
  const tenancy = overlap(period, input.agreement);
  const warnings = []; const blockers = []; const lines = []; const invalid = [];
  // informational: warnings that ask for nothing; documents: what is missing on paper
  const informational = []; const documents = []; const missing = [];
  const tell = (list, text, ...also) => { list.push(text); for (const a of also) a.push(text); };
  const tenancyDays = tenancy ? days(tenancy.from, tenancy.to) : 0;
  const line = (kind, label, base, numerator, denominator, amount, way = '', extra = {}) => lines.push({ kind, label, base_cents: base, numerator, denominator, amount_cents: amount, way, ...extra });
  const byDays = (kind, label, base, n, of, mark = '', key = null) => line(kind, label, base, n, of, share(base, n, of), `${key?.way || ''}${euro(base)} × ${n} / ${of} Tage${mark}`, key?.extra);
  const settle = input.settle || { operating: true, heating: true };
  if (!settle.operating && !settle.heating) {
    return { days: tenancyDays, period_days: periodDays, part_year: false, scheduled: false, lines: [], costs_cents: 0, tax_cents: 0, co2_cents: 0, prepayments_cents: 0, prepayments_calculated_cents: 0,
      result_cents: null, warnings: [], blockers: [NOT_SETTLED], invalid: [NOT_SETTLED], informational: [], documents: [], missing_costs: [], heating_twice: [], heating_choice_needed: false };
  }
  if (!tenancy) warnings.push('Das Mietverhältnis liegt nicht im Zeitraum.');
  const excluded = new Map((input.exclusions || []).map((x) => [x.cost_type, x]));
  for (const x of excluded.values()) tell(warnings, `Nicht umgelegt: ${x.label || x.cost_type} (${x.reason}).`, informational);

  const units = (tenancy ? input.units : []).map((u) => ({ ...u, span: overlap(tenancy, { from: u.from, to: u.to }) })).filter((u) => u.span);
  const chargeable = (u) => input.items.filter((i) => i.unit === u.unit && i.allocatable && !excluded.has(i.cost_type) && settle[i.heating ? 'heating' : 'operating']);
  // of two heating sources only the chosen one counts
  const itemsOf = (u) => oneSource(chargeable(u), input.heating_source);
  const needsMethod = units.some((u) => days(u.span.from, u.span.to) < periodDays && itemsOf(u).some((i) => i.heating));
  const override = settle.heating ? input.heating_override ?? null : null;
  const hot = settle.heating ? input.hot_water_override ?? null : null;
  const cold = settle.operating ? input.cold_water_override ?? null : null;
  // a reading given without a choice is shown as such, but it does not count as the choice
  let method = (settle.heating && input.heating_method) || (override !== null || hot !== null ? 'reading' : null);
  if (method === 'reading' && override === null && hot === null) { blockers.push('Zwischenablesung gewählt: bitte die abgelesenen Kosten für Heizung oder Warmwasser eintragen.'); method = null; }
  if (needsMethod && !input.heating_method) {
    const choose = `Teiljahr (${date(tenancy.from)} bis ${date(tenancy.to)}): Methode für die Heizkosten wählen (Zwischenablesung, Gradtage oder Tage).`;
    blockers.push(choose);
    if (!method) tell(warnings, 'Bis dahin sind die Heizkosten nach Tagen gerechnet.', informational);
  }
  const values = { heating: method === 'reading' ? override : null, hot, cold };
  const read = interim.reading(values);

  const twice = new Set(); let choose_ = false;
  for (const u of units) {
    const { span } = u;
    const n = days(span.from, span.to);
    const statements = input.statements.filter((s) => s.unit === u.unit);
    // a meter service alone says nothing about the operating costs
    if (!statements.some((s) => !settle.operating || s.source !== 'meter')) {
      const text = `${u.label}: Für den Zeitraum fehlt die Hausgeldabrechnung.`;
      // a flat or shop is never released without it: the advances would come back as a credit
      if (u.statement_required) tell(blockers, text, documents);
      else tell(warnings, text, u.statement_expected === false ? informational : documents);
    } else if (statements.some((s) => s.status !== 'complete')) tell(blockers, `${u.label}: Die Hausgeldabrechnung ist noch nicht vollständig.`, documents);
    const sources = new Map();
    for (const i of itemsOf(u)) sources.set(i.label, (sources.get(i.label) || new Set()).add(i.source));
    const choice = sourceChoice(u.label, chargeable(u), input.heating_source);
    if (choice.blocker) { blockers.push(choice.blocker); choose_ = true; }
    const billing = sourcesOf(chargeable(u));
    if (billing.length > 1) billing.forEach((s) => twice.add(s));
    if (choice.note) tell(warnings, choice.note, informational);
    // an item left out by the agreement was still entered
    const entered = input.items.filter((i) => i.unit === u.unit && i.allocatable);
    for (const text of missingCosts(u, statements, entered, settle.heating && override === null)) tell(missing, text, documents);
    for (const [label, from] of sources) if (from.size > 1) warnings.push(`${u.label}: „${label}“ steht in zwei Quellen und wird doppelt gerechnet. Bitte prüfen.`);
    for (const i of itemsOf(u)) if (i.type_allocatable === 0) warnings.push(`${u.label}: „${i.label}“ ist nach der Betriebskostenverordnung nicht umlagefähig, steht aber in der Abrechnung.`);
    // the tenant has to see each allocatable item with its total, key and share; a lump sum hides them
    if (itemsOf(u).some((i) => i.cost_type === 'weg_operating')) tell(warnings, `${u.label}: Die Betriebskosten stehen nur als eine Summe. Bitte die umlagefähigen Posten der Hausgeldabrechnung einzeln erfassen.`, documents);
    const unkeyed = itemsOf(u).filter((i) => i.cost_type !== 'weg_operating' && i.allocation_key !== 'direct' && !keyOfItem(i).complete);
    if (unkeyed.length) warnings.push(`${u.label}: Gesamtkosten und Verteilerschlüssel der Anlage fehlen bei ${[...new Set(unkeyed.map((i) => i.label))].join(', ')}. Ohne sie kann der Mieter die Verteilung nicht nachvollziehen.`);
    for (const item of itemsOf(u)) {
      const key = keyOfItem(item);
      const problem = itemProblem(item);
      if (problem) blockers.push(`${u.label}, ${item.label}: ${problem}.`);
      const known = blockers.length;
      const parts = partsOf(item, method, values, blockers, u.label);
      documents.push(...blockers.slice(known));
      for (const part of parts) {
        if (read.replaces(part)) continue;
        // a part year without a reading value is an estimate and says so
        const by = item.heating && n < periodDays ? (part.degrees ? 'Gradtagen' : 'Tagen') : null;
        const estimate = by ? ` (Schätzung nach ${by})` : '';
        if (by && method) warnings.push(`${u.label}: ${part.label} ist ohne Ablesewert geschätzt (Schätzung nach ${by}).`);
        const scale = (kind, label, base) => {
          const shown = kind === 'cost' ? key : null;
          if (!part.degrees) return byDays(kind, label, base, n, periodDays, estimate, shown);
          const own = degreeWeight(span, input.degree_days); const all = degreeWeight(period, input.degree_days);
          return line(kind, label, base, null, null, share(base, own, all), `${shown?.way || ''}${euro(base)} × ${permille(own)} / ${permille(all)} Gradtagsanteile${estimate}`, shown?.extra);
        };
        scale('cost', costLabel(u.label, part.label), part.amount);
        if (part.co2) scale('co2', co2Label(u.label, part.label), -part.co2);
      }
    }
    if (n < periodDays && cold === null && itemsOf(u).some((i) => interim.kindOf(i) === 'cold' && i.allocation_key === 'consumption')) {
      warnings.push(`${u.label}: Teiljahr mit Wasserkosten nach Verbrauch ohne Ablesewert für Kaltwasser.`);
    }
    let taxed = 0;
    const taxes = settle.operating && !excluded.has('property_tax');
    for (const notice of input.notices.filter((x) => taxes && x.unit === u.unit)) {
      const part = overlap(span, { from: notice.from, to: notice.to });
      if (!part) continue;
      for (let year = Number(part.from.slice(0, 4)); year <= Number(part.to.slice(0, 4)); year += 1) {
        const calendar = { from: `${year}-01-01`, to: `${year}-12-31` };
        const inYear = overlap(part, calendar); const k = days(inYear.from, inYear.to); taxed += k;
        byDays('tax', `${u.label}: Grundsteuer ${year}`, notice.annual_cents, k, days(calendar.from, calendar.to));
      }
    }
    if (taxes && taxed < n && u.tax_expected !== false) tell(warnings, `${u.label}: Für ${taxed ? 'einen Teil des Zeitraums' : 'den Zeitraum'} fehlt der Grundsteuerbescheid.`, documents);
  }
  if (tenancy) {
    invalid.push(...read.invalid());
    read.lines(line, share, !!input.heating_override_co2_deducted);
  }
  if (input.terms.some((t) => t.kind === 'flat_fee' && tenancy && overlap(tenancy, t))) tell(warnings, 'Es ist eine Pauschale vereinbart: Pauschalen werden nicht abgerechnet.', informational);
  for (const [kind, label] of Object.entries(TERMS)) {
    if (SIDE[kind] && !settle[SIDE[kind]]) continue;
    const own = input.terms.filter((t) => t.kind === kind);
    if (!tenancy || !own.length) continue;
    for (const gap of uncovered(own, tenancy)) warnings.push(`Lücke bei ${label}: ${date(gap.from)} bis ${date(gap.to)}.`);
  }

  const sum = (kinds) => lines.filter((l) => kinds.includes(l.kind)).reduce((s, l) => s + l.amount_cents, 0);
  const costs = sum(['cost', 'heating']); const tax = sum(['tax']); const co2 = -sum(['co2']) || 0;

  const advances = []; let calculated = 0;
  for (const t of tenancy ? input.terms.filter((x) => ADVANCES[x.kind] && settle[SIDE[x.kind]]) : []) {
    const span = overlap(tenancy, { from: t.from, to: t.to });
    if (!span) continue;
    const m = monthly(t.amount_cents, span); calculated += m.cents;
    advances.push({ label: `${ADVANCES[t.kind]} ${date(span.from)} bis ${date(span.to)}`, base: t.amount_cents, months: m.months, cents: m.cents });
  }
  const paid = input.paid_override ?? null;
  const scheduled = paid === null && advances.length > 0;
  if (scheduled) tell(warnings, 'Vorauszahlung nach Soll (laut Vertrag): bitte mit den tatsächlichen Zahlungen vergleichen.', informational);
  if (paid === null) for (const a of advances) line('prepayment', `${a.label} (${String(a.months).replace('.', ',')} Monate)`, a.base, null, null, -a.cents || 0, `${euro(a.base)} je Monat`);
  else line('prepayment', 'Tatsächlich gezahlte Vorauszahlungen', paid, null, null, -paid || 0);
  const prepayments = paid ?? calculated;

  return { days: tenancyDays, period_days: periodDays, part_year: needsMethod, scheduled, lines: lines.map((l, i) => ({ position: i + 1, ...l })), costs_cents: costs, tax_cents: tax, co2_cents: co2,
    prepayments_cents: prepayments, prepayments_calculated_cents: calculated, result_cents: costs + tax - co2 - prepayments, warnings, blockers: [...blockers, ...missing, ...invalid], invalid, informational, documents, missing_costs: missing,
    heating_twice: [...twice], heating_choice_needed: choose_ };
}

module.exports = { calculate, share, monthly, itemProblem, NOT_SETTLED };
