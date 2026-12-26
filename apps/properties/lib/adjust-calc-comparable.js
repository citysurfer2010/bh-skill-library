'use strict';
/** Increase to the local comparative rent (§§ 558 to 558b BGB). Pure: everything comes in, nothing is read or written. */
const { euro, date } = require('./format');
const rules_ = require('./adjust-rules');
const cal = require('./adjust-calendar');
const history = require('./adjust-history');
const { result, done } = require('./adjust-result');

const same = (a, b) => String(a || '').replace(/\s+/g, ' ').trim().toLowerCase() === String(b || '').replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * input: { today, place, start_on, terms (cold rent of one position), area_sqm, reference: { per_sqm_cents, field, source, as_of, qualified } | null,
 *   blockers: [from the tenancy], rules? }
 */
function comparable(input) {
  const { today, place, terms, rules = rules_.RULES } = input;
  const out = result('comparable', { blockers: [...(input.blockers || [])] });
  const current = history.rentOn(terms, today) || history.rentOn(terms, input.start_on);
  if (!current) { out.blockers.push('Keine Kaltmiete erfasst.'); return done(out); }
  out.old_cents = current.amount_cents;
  const since = history.lastChange(terms, today > input.start_on ? today : input.start_on);
  const unchanged = cal.after(since, 15);
  const request = cal.after(since, 12);
  const send = cal.latest(today, request, cal.monthStart(cal.nextFirst(unchanged), -3));
  const effective = cal.monthStart(send, 3);
  Object.assign(out, { send_from: send, effective_on: effective });
  out.lines.push(`Die Kaltmiete von ${euro(current.amount_cents)} gilt seit dem ${date(since)}.`,
    `Unverändert für 15 Monate: Wirkung frühestens ab ${date(cal.nextFirst(unchanged))}. Ein Jahr Wartezeit: Schreiben frühestens ab ${date(request)}.`,
    `Geht das Schreiben am ${date(send)} zu, gilt die neue Miete ab ${date(effective)}.`);

  const cap = rules_.ruleFor('cap', place, send, rules);
  const table = rules_.ruleFor('rent_table', place, send, rules);
  if (!cap || !table) { out.blockers.push(rules_.missing(place)); out.codes.push('rule_missing'); return done(out); }
  out.notes.push(rules_.hintOf(cap), rules_.hintOf(table));
  // whether it is a qualified table comes from the rule, never from the entry
  out.qualified = !!table.qualified;

  const back = cal.monthStart(effective, -36);
  const baseDay = back < input.start_on ? input.start_on : back;
  const base = history.rentOn(terms, baseDay);
  if (!base) { out.blockers.push(`Miethistorie fehlt: bitte die Kaltmiete am ${date(baseDay)} erfassen.`); return done(out); }
  const extra = history.modernised(terms, baseDay, effective);
  const limit = cal.floorShare(base.amount_cents, 100 + cap.value, 100) + extra;
  out.lines.push(`Kappungsgrenze ${cap.value} % in drei Jahren (${rules_.describe(cap)}): am ${date(baseDay)} galten ${euro(base.amount_cents)}, höchstens also ${euro(limit)}.`);
  if (extra) out.lines.push(`Darin ${euro(extra)} aus Modernisierung, die nicht auf die Kappung zählen.`);
  out.base = { day: baseDay, cents: base.amount_cents, pct: cap.value };

  const ref = input.reference;
  if (!ref || !same(ref.edition, table.value)) out.codes.push('rent_table_missing');
  if (!ref) out.blockers.push('Kein Mietspiegelwert mit Fundstelle eingetragen: ohne Wert kein Betrag.');
  if (!input.area_sqm) { out.blockers.push('Wohnfläche der Einheit fehlt.'); out.codes.push('area_missing'); }
  if (ref && !same(ref.edition, table.value)) out.blockers.push(`Der eingetragene Wert stammt aus „${ref.edition || 'ohne Ausgabe'}“, gültig ist „${table.value}“: bitte den Wert aus dem gültigen Mietspiegel eintragen.`);
  if (!ref || !input.area_sqm || !same(ref.edition, table.value)) return done(out);
  const usual = cal.floorShare(ref.per_sqm_cents, Math.round(input.area_sqm * 100), 100);
  out.lines.push(`Mietspiegel (${ref.source}, Stand ${date(ref.as_of)}, ${ref.field}): ${euro(ref.per_sqm_cents)} je m² × ${input.area_sqm.toLocaleString('de-DE')} m² = ${euro(usual)}.`);
  out.max_cents = Math.min(limit, usual);
  if (out.max_cents <= current.amount_cents) {
    out.blockers.push(usual <= current.amount_cents ? 'Die Miete liegt bereits am oder über dem Mietspiegelwert.' : 'Die Kappungsgrenze ist ausgeschöpft.');
    out.max_cents = current.amount_cents;
    return done(out);
  }
  out.new_cents = out.max_cents;
  out.lines.push(`Höchstbetrag ist der niedrigere Wert: ${euro(out.max_cents)}, das sind ${euro(out.max_cents - current.amount_cents)} mehr je Monat.`);
  return done(out);
}

module.exports = { comparable };
