'use strict';
/** Stepped rent (§ 557a) and modernisation by hand (§ 559 BGB). Pure. */
const { euro, date } = require('./format');
const rules_ = require('./adjust-rules');
const cal = require('./adjust-calendar');
const history = require('./adjust-history');
const { result, done } = require('./adjust-result');

/** The next step of the contract: it counts by itself, there is nothing to send. input: { today, place, terms, blockers, rules? } */
function staffel(input) {
  const { today, place, terms, rules = rules_.RULES } = input;
  const out = result('step', { blockers: [...(input.blockers || [])] });
  const next = [...terms].sort((a, b) => a.valid_from.localeCompare(b.valid_from)).find((t) => t.reason === 'step' && t.valid_from > today);
  if (!next) { out.blockers.push('Keine weitere Staffel erfasst.'); return done(out); }
  const before = history.rentOn(terms, cal.monthEnd(next.valid_from, -1)) || history.rentOn(terms, today);
  Object.assign(out, { effective_on: next.valid_from, old_cents: before?.amount_cents ?? null, new_cents: next.amount_cents, max_cents: next.amount_cents });
  out.lines.push(`Laut Vertrag gilt ab ${date(next.valid_from)} die Kaltmiete ${euro(next.amount_cents)}. Ein Schreiben ist nicht nötig.`);
  const since = history.lastChange(terms.filter((t) => t.valid_from < next.valid_from));
  if (since && next.valid_from < cal.after(since, 12)) out.notes.push(`Achtung: weniger als ein Jahr nach dem Stand ab ${date(since)} (§ 557a Abs. 2 BGB). Bitte die Staffel prüfen.`);
  const brake = rules_.ruleFor('rent_brake', place, next.valid_from, rules);
  if (!brake) out.notes.push(place ? `${rules_.missing(place)}: ob die Mietpreisbremse gilt, ist nicht eingetragen.` : rules_.missing(place));
  if (brake?.value) out.notes.push(`In ${place} gilt die Mietpreisbremse, sie gilt für jede Stufe (§ 557a Abs. 4 BGB). Bitte die Höhe prüfen.`, rules_.hintOf(brake));
  return { ...done(out), possible: false };
}

/**
 * input: { today, terms, area_sqm, cost_cents, maintenance_cents, funding_cents, announced_properly, announced_cents (monthly increase announced),
 *   new_cents (if less than the maximum is asked), blockers, rules? }
 */
function modernization(input) {
  const { today, terms, area_sqm: area, rules = rules_.RULES } = input;
  const effect = rules_.ruleFor('effect_modernization', '*', today, rules);
  const delay = rules_.ruleFor('effect_modernization_delay', '*', today, rules);
  const out = result('modernization', { blockers: [...(input.blockers || [])], send_from: today });
  if (!effect || !delay) { out.blockers.push('Regel zur Wirkungsfrist der Modernisierung prüfen'); return done(out); }
  const current = history.rentOn(terms, today);
  out.old_cents = current?.amount_cents ?? null;
  if (!current) out.blockers.push('Keine Kaltmiete erfasst.');
  if (!area) out.blockers.push('Wohnfläche der Einheit fehlt.');
  if (!(input.cost_cents > 0)) out.blockers.push('Kosten der Modernisierung für diese Wohnung eingeben.');
  if (input.announced_properly === undefined || (input.announced_properly && input.announced_cents === undefined)) {
    out.blockers.push('Angeben: wurde die Modernisierung ordnungsgemäß angekündigt, und welche monatliche Erhöhung wurde angekündigt?');
  }
  if (!current || !area || !(input.cost_cents > 0)) return done(out);
  const keep = input.maintenance_cents || 0; const funded = input.funding_cents || 0;
  const cost = Math.max(0, input.cost_cents - keep - funded);
  const eight = cal.floorShare(cost, 8, 1200);
  const hundredths = Math.round(area * 100);
  const perSqm = current.amount_cents * 100 < 700 * hundredths ? 200 : 300;
  const used = history.modernised(terms, cal.monthStart(today, -72), '9999-12-31');
  const room = Math.max(0, cal.floorShare(perSqm, hundredths, 100) - used);
  const plus = Math.min(eight, room);
  const asked = input.new_cents !== undefined ? input.new_cents - current.amount_cents : plus;
  const late = !input.announced_properly || asked * 10 > (input.announced_cents || 0) * 11;
  out.effect_months = effect.value + (late ? delay.value : 0);
  out.effective_on = cal.monthStart(today, out.effect_months);
  out.lines.push(`Kosten: ${euro(input.cost_cents)}.`, `Davon ab für ersparte Erhaltung: ${euro(keep)}.`, `Davon ab für Förderung: ${euro(funded)}.`, `Anrechenbare Kosten: ${euro(cost)}.`,
    `8 % im Jahr, je Monat: ${euro(eight)}.`,
    `Grenze in sechs Jahren: ${euro(perSqm)} je m² × ${area.toLocaleString('de-DE')} m², davon schon genutzt ${euro(used)}, übrig ${euro(room)}.`,
    `Neue Kaltmiete: ${euro(current.amount_cents)} + ${euro(plus)} = ${euro(current.amount_cents + plus)}.`);
  if (late) out.notes.push(input.announced_properly ? `Mehr als 10 % über der angekündigten Erhöhung: die Wirkung tritt ${delay.value} Monate später ein.` : `Nicht ordnungsgemäß angekündigt: die Wirkung tritt ${delay.value} Monate später ein.`);
  out.notes.push(rules_.hintOf(effect), rules_.hintOf(delay), 'Heizungstausch und Härtefälle haben eigene Grenzen, bitte prüfen.');
  out.max_cents = current.amount_cents + plus;
  if (plus) out.new_cents = out.max_cents; else out.blockers.push('Die Grenze je m² ist ausgeschöpft.');
  return done(out);
}

module.exports = { staffel, modernization };
