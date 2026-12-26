'use strict';
/** Advance payments after a statement (§ 560 Abs. 4 BGB): the allocable costs of each side by month, both sides in one. Pure. */
const { euro, date } = require('./format');
const rules_ = require('./adjust-rules');
const cal = require('./adjust-calendar');
const { result, done } = require('./adjust-result');

const SIDES = { service_advance: 'Betriebskosten', heating_advance: 'Heizkosten' };

/**
 * The advances of a month together never exceed the costs of a month. Where a side stays for lack of figures, each changed side was
 * computed from its own costs alone, which keeps it within them. → sentence | null
 */
function tooHigh({ total_cents: total, running, months }, positions, silent) {
  if (silent || !positions.length || total === null || total === undefined || !running) return null;
  const next = Object.entries(running).reduce((s, [kind, cents]) => s + (positions.find((p) => p.term_kind === kind)?.new_cents ?? cents), 0);
  const most = cal.floorShare(Math.max(0, total), 1, months);
  return next > most ? `Die Vorauszahlungen wären zusammen ${euro(next)} im Monat, mehr als die Kosten der Abrechnung (${euro(most)} je Monat): bitte die laufenden Vorauszahlungen prüfen.` : null;
}

/**
 * input: { today, sides: [{ kind, unit, current_cents, cost_cents (null: not in the statement) }], months (covered, 1 to 12), statement, period_to, total_cents (all costs net of CO2), running: { kind: cents } (every agreed advance), blockers, rules? }
 * a side may say seasonal (it holds heating) and combined (it holds everything)
 * → positions: the sides whose amount changes; a side without an amount is said in the notes.
 */
function advance(input) {
  const { today, months, rules = rules_.RULES } = input;
  const effect = rules_.ruleFor('effect_advance', '*', today, rules);
  const out = result('advance', { blockers: [...(input.blockers || [])], send_from: today, effective_on: effect && cal.monthStart(today, effect.value), positions: [] });
  if (!effect) { out.blockers.push('Regel zur Wirkungsfrist der Vorauszahlung prüfen'); return done(out); }
  const without = [];
  let silent = false;
  for (const side of input.sides) {
    const what = side.combined ? 'Betriebs- und Heizkosten' : SIDES[side.kind];
    if (side.cost_cents === null) { silent = true; without.push(`In der Abrechnung ${input.statement} fehlen die ${what} als eigene Posten: ohne sie kein Betrag.`); continue; }
    // some winter or summer months say nothing about a year of heating
    if ((side.seasonal ?? side.kind === 'heating_advance') && months < 12) { silent = true; without.push(`${what}: die Abrechnung ${input.statement} deckt nur ${months} Monate ab. Ein Teil des Jahres steht nicht für das Jahr, deshalb kein Betrag.`); continue; }
    if (months < 12) out.notes.push(`${what}: nur ${months} Monate abgerechnet und auf den Monat gerechnet. Bitte prüfen, ob das angemessen ist.`);
    const perMonth = cal.floorShare(Math.max(0, side.cost_cents), 1, months);
    const amount = Math.floor(perMonth / 100) * 100;
    if (amount === side.current_cents) { without.push(`${what}: keine Änderung der Vorauszahlung.`); continue; }
    out.positions.push({ term_kind: side.kind, unit: side.unit, old_cents: side.current_cents, new_cents: amount });
    out.lines.push(`Umlagefähige ${what} laut Abrechnung ${input.statement} bis ${date(input.period_to)}: ${euro(side.cost_cents)}. Verteilt auf ${months} ${months === 1 ? 'Monat' : 'Monate'}: ${euro(perMonth)} je Monat.`,
      `${what}-Vorauszahlung: bisher ${euro(side.current_cents)}, neu auf volle Euro abgerundet ${euro(amount)}.`);
  }
  if (!out.positions.length) out.blockers.push(...without); else out.notes.push(...without);
  const over = tooHigh(input, out.positions, silent);
  if (over) out.blockers.push(over);
  if (out.positions.length) {
    const sum = (key) => out.positions.reduce((s, p) => s + p[key], 0);
    Object.assign(out, { old_cents: sum('old_cents'), new_cents: sum('new_cents'), max_cents: sum('new_cents') });
  }
  out.notes.push(rules_.hintOf(effect));
  const made = done(out);
  // two sides may change in opposite directions and add up to the same total
  return { ...made, possible: !made.blockers.length && made.positions.length > 0 };
}

module.exports = { advance, SIDES };
