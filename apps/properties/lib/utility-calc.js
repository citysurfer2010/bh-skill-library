'use strict';
/**
 * Preview of the service charge settlement, a pure calculation in whole cents. Positive result = the tenant pays, negative = credit.
 * Costs count by days of the tenancy in the billing period, property tax by days of each calendar year, advances by month.
 * Heating of a part year follows the chosen method (reading, degree days or days); CO2 is deducted in the ratio of its heating costs.
 * Every line carries its way of calculation. Rounding is commercial (half away from zero), once per line.
 */
const { days, overlap, uncovered } = require('./dates');
const { degreeWeight, permille } = require('./heating');
const { euro, date } = require('./format');

/** round(amount × num / den) without floating point error */
function share(amount, num, den) {
  const sign = amount < 0 ? -1 : 1;
  const a = BigInt(Math.abs(amount)) * BigInt(num); const d = BigInt(den);
  return sign * Number((a * 2n + d) / (d * 2n)) || 0;
}

const lastDay = (ym) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate();

/** Monthly amount over a span: full months count once, partial months by days. Returned as a fraction over 1:CENT_PARTS. */
const PARTS = 377580; // least common multiple of 28, 29, 30 and 31 (= 4 · 3 · 5 · 7 · 29 · 31)
function monthly(amount, span) {
  let ym = span.from.slice(0, 7); let total = 0n; let months = 0;
  while (ym <= span.to.slice(0, 7)) {
    const len = lastDay(ym);
    const part = overlap(span, { from: `${ym}-01`, to: `${ym}-${len}` });
    if (part) { const n = days(part.from, part.to); total += BigInt(amount) * BigInt(n) * BigInt(PARTS / len); months += n / len; }
    const next = Number(ym.slice(5, 7)) + 1;
    ym = next > 12 ? `${Number(ym.slice(0, 4)) + 1}-01` : `${ym.slice(0, 4)}-${String(next).padStart(2, '0')}`;
  }
  return { cents: Number((total * 2n + BigInt(PARTS)) / (BigInt(PARTS) * 2n)), months: Math.round(months * 100) / 100 };
}

const ADVANCES = { service_advance: 'Betriebskosten-Vorauszahlung', heating_advance: 'Heizkosten-Vorauszahlung' };
const TERMS = { cold_rent: 'Kaltmiete', ...ADVANCES };

/** A heating part lies between 0 and the amount (a credit: same sign), the landlord's CO2 is never more than the amount. → message | null */
function itemProblem(i) {
  const part = i.heating_part_cents ?? null;
  if (part !== null && (part < Math.min(0, i.amount_cents) || part > Math.max(0, i.amount_cents))) return `Davon Heizung (${euro(part)}) muss zwischen 0,00 € und dem Betrag ${euro(i.amount_cents)} liegen`;
  if (i.co2_landlord_cents > Math.max(0, i.amount_cents)) return `Der CO2-Anteil Vermieter (${euro(i.co2_landlord_cents)}) darf nicht größer als der Betrag ${euro(i.amount_cents)} sein`;
  return null;
}

/** The parts of one cost item of one unit: { amount, co2, degrees } — degrees: weighted by degree days instead of days. */
function partsOf(item, method, blockers, label) {
  const co2 = item.co2_deducted ? 0 : item.co2_landlord_cents || 0;
  if (!item.heating || method !== 'degree_days' || item.cost_type === 'hot_water') return [{ label: item.label, amount: item.amount_cents, co2 }];
  if (item.cost_type !== 'combined_heating') return [{ label: item.label, amount: item.amount_cents, co2, degrees: true }];
  if (item.heating_part_cents === null || item.heating_part_cents === undefined) {
    blockers.push(`${label}: Der Sammelposten „${item.label}“ braucht eine Aufteilung (davon Heizung).`);
    return [{ label: item.label, amount: item.amount_cents, co2 }];
  }
  const heat = item.heating_part_cents;
  const heatCo2 = item.amount_cents ? share(co2, heat, item.amount_cents) : 0;
  return [{ label: `${item.label}, Anteil Heizung`, amount: heat, co2: heatCo2, degrees: true },
    { label: `${item.label}, Anteil Warmwasser`, amount: item.amount_cents - heat, co2: co2 - heatCo2 }];
}

/**
 * input: { period: {from,to}, agreement: {from,to}, units: [{ unit, label, from, to }], statements: [{ unit, from, to, status }],
 *   items: [{ unit, label, cost_type, source, heating, allocatable, amount_cents, heating_part_cents, co2_landlord_cents, co2_deducted }],
 *   notices: [{ unit, from, to, annual_cents }], terms: [{ kind, amount_cents, from, to }], degree_days: [{ from_month, to_month, permille }],
 *   heating_method, heating_override, heating_override_co2_deducted, paid_override }
 * → lines, totals, warnings, blockers (reasons that forbid a release) and invalid (blockers that also forbid saving)
 */
function calculate(input) {
  const { period } = input;
  const periodDays = days(period.from, period.to);
  const tenancy = overlap(period, input.agreement);
  const warnings = []; const blockers = []; const lines = []; const invalid = [];
  const tenancyDays = tenancy ? days(tenancy.from, tenancy.to) : 0;
  const line = (kind, label, base, numerator, denominator, amount, way = '') => lines.push({ kind, label, base_cents: base, numerator, denominator, amount_cents: amount, way });
  const byDays = (kind, label, base, n, of) => line(kind, label, base, n, of, share(base, n, of), `${euro(base)} × ${n} / ${of} Tage`);
  if (!tenancy) warnings.push('Das Mietverhältnis liegt nicht im Zeitraum.');

  const units = (tenancy ? input.units : []).map((u) => ({ ...u, span: overlap(tenancy, { from: u.from, to: u.to }) })).filter((u) => u.span);
  const itemsOf = (u) => input.items.filter((i) => i.unit === u.unit && i.allocatable);
  const needsMethod = units.some((u) => days(u.span.from, u.span.to) < periodDays && itemsOf(u).some((i) => i.heating));
  const override = input.heating_override ?? null;
  // a reading given without a choice is shown as such, but it does not count as the choice
  let method = input.heating_method || (override !== null ? 'reading' : null);
  if (method === 'reading' && override === null) { blockers.push('Zwischenablesung gewählt: bitte den tatsächlichen Heizkostenanteil eintragen.'); method = null; }
  if (needsMethod && !input.heating_method) {
    const choose = `Teiljahr (${date(tenancy.from)} bis ${date(tenancy.to)}): Methode für die Heizkosten wählen (Zwischenablesung, Gradtage oder Tage).`;
    blockers.push(choose);
    if (!method) warnings.push('Bis dahin sind die Heizkosten nach Tagen gerechnet.');
  }
  const reading = method === 'reading';
  let readingBase = 0; let readingCo2 = 0;

  for (const u of units) {
    const { span } = u;
    const n = days(span.from, span.to);
    const statements = input.statements.filter((s) => s.unit === u.unit);
    if (!statements.length) warnings.push(`${u.label}: Für den Zeitraum fehlt die Hausgeldabrechnung.`);
    else if (statements.some((s) => s.status !== 'complete')) blockers.push(`${u.label}: Die Hausgeldabrechnung ist noch nicht vollständig.`);
    const sources = new Map();
    for (const i of itemsOf(u)) sources.set(i.label, (sources.get(i.label) || new Set()).add(i.source));
    for (const [label, from] of sources) if (from.size > 1) warnings.push(`${u.label}: „${label}“ steht in zwei Quellen und wird doppelt gerechnet. Bitte prüfen.`);
    for (const item of itemsOf(u)) {
      const problem = itemProblem(item);
      if (problem) blockers.push(`${u.label}, ${item.label}: ${problem}.`);
      if (reading && item.heating) { readingBase += item.amount_cents; if (!item.co2_deducted) readingCo2 += item.co2_landlord_cents || 0; continue; }
      for (const part of partsOf(item, method, blockers, u.label)) {
        const scale = (kind, label, base) => {
          if (!part.degrees) return byDays(kind, label, base, n, periodDays);
          const own = degreeWeight(span, input.degree_days); const all = degreeWeight(period, input.degree_days);
          return line(kind, label, base, null, null, share(base, own, all), `${euro(base)} × ${permille(own)} / ${permille(all)} Gradtagsanteile`);
        };
        scale('cost', `${u.label}: ${part.label}`, part.amount);
        if (part.co2) scale('co2', `${u.label}: CO2-Anteil Vermieter (${part.label})`, -part.co2);
      }
    }
    let taxed = 0;
    for (const notice of input.notices.filter((x) => x.unit === u.unit)) {
      const part = overlap(span, { from: notice.from, to: notice.to });
      if (!part) continue;
      for (let year = Number(part.from.slice(0, 4)); year <= Number(part.to.slice(0, 4)); year += 1) {
        const calendar = { from: `${year}-01-01`, to: `${year}-12-31` };
        const inYear = overlap(part, calendar); const k = days(inYear.from, inYear.to); taxed += k;
        byDays('tax', `${u.label}: Grundsteuer ${year}`, notice.annual_cents, k, days(calendar.from, calendar.to));
      }
    }
    if (taxed < n) warnings.push(`${u.label}: Für ${taxed ? 'einen Teil des Zeitraums' : 'den Zeitraum'} fehlt der Grundsteuerbescheid.`);
  }
  if (reading && tenancy) {
    if (override > Math.max(0, readingBase)) invalid.push(`Der Heizkostenanteil laut Ablesung (${euro(override)}) darf nicht größer als die erfassten Heizkosten ${euro(readingBase)} sein.`);
    if (readingCo2 > Math.max(0, readingBase)) invalid.push(`Der CO2-Anteil Vermieter (${euro(readingCo2)}) ist größer als die erfassten Heizkosten ${euro(readingBase)}.`);
    const without = !!input.heating_override_co2_deducted;
    line('heating', 'Heizkosten laut Zwischenablesung', override, null, null, override, `laut Ablesung${without ? ', bereits ohne CO2-Anteil' : ''}`);
    if (!without && readingCo2 && readingBase) {
      line('co2', 'CO2-Anteil Vermieter zur Zwischenablesung', -readingCo2, null, null, -share(readingCo2, override, readingBase), `${euro(readingCo2)} × ${euro(override)} / ${euro(readingBase)}`);
    }
  }
  if (input.terms.some((t) => t.kind === 'flat_fee' && tenancy && overlap(tenancy, t))) warnings.push('Es ist eine Pauschale vereinbart: Pauschalen werden nicht abgerechnet.');
  for (const [kind, label] of Object.entries(TERMS)) {
    const own = input.terms.filter((t) => t.kind === kind);
    if (!tenancy || !own.length) continue;
    for (const gap of uncovered(own, tenancy)) warnings.push(`Lücke bei ${label}: ${date(gap.from)} bis ${date(gap.to)}.`);
  }

  const sum = (kinds) => lines.filter((l) => kinds.includes(l.kind)).reduce((s, l) => s + l.amount_cents, 0);
  const costs = sum(['cost', 'heating']); const tax = sum(['tax']); const co2 = -sum(['co2']) || 0;

  const advances = []; let calculated = 0;
  for (const t of tenancy ? input.terms.filter((x) => ADVANCES[x.kind]) : []) {
    const span = overlap(tenancy, { from: t.from, to: t.to });
    if (!span) continue;
    const m = monthly(t.amount_cents, span); calculated += m.cents;
    advances.push({ label: `${ADVANCES[t.kind]} ${date(span.from)} bis ${date(span.to)}`, base: t.amount_cents, months: m.months, cents: m.cents });
  }
  const paid = input.paid_override ?? null;
  const scheduled = paid === null && advances.length > 0;
  if (scheduled) warnings.push('Vorauszahlung nach Soll (laut Vertrag): bitte mit den tatsächlichen Zahlungen vergleichen.');
  if (paid === null) for (const a of advances) line('prepayment', `${a.label} (${String(a.months).replace('.', ',')} Monate)`, a.base, null, null, -a.cents || 0, `${euro(a.base)} je Monat`);
  else line('prepayment', 'Tatsächlich gezahlte Vorauszahlungen', paid, null, null, -paid || 0);
  const prepayments = paid ?? calculated;

  return { days: tenancyDays, period_days: periodDays, part_year: needsMethod, scheduled, lines: lines.map((l, i) => ({ position: i + 1, ...l })), costs_cents: costs, tax_cents: tax, co2_cents: co2,
    prepayments_cents: prepayments, prepayments_calculated_cents: calculated, result_cents: costs + tax - co2 - prepayments, warnings, blockers: [...blockers, ...invalid], invalid };
}

module.exports = { calculate, share, monthly, itemProblem };
