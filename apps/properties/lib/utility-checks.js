'use strict';
/** What must not slip through unnoticed: heating costs billed by two sources, and a statement without the costs it should have. */

/** Heating, hot water and the combined item are one thing: the meter service and the owners' statement may both bill it. */
const HEATING_GROUP = ['heating', 'hot_water', 'combined_heating'];
const SOURCES = { weg: 'Hausgeldabrechnung der WEG', meter: 'Messdienst', own: 'Eigene Belege' };

const sourcesOf = (items) => [...new Set(items.filter((i) => HEATING_GROUP.includes(i.cost_type)).map((i) => i.source))];

/** The items that count: of two heating sources only the chosen one. */
function oneSource(items, chosen) {
  const from = sourcesOf(items);
  return from.length > 1 && from.includes(chosen) ? items.filter((i) => !HEATING_GROUP.includes(i.cost_type) || i.source === chosen) : items;
}

/** → { blocker } | { note } | {} for the heating sources of one unit */
function sourceChoice(label, items, chosen) {
  const from = sourcesOf(items);
  if (from.length < 2) return {};
  if (!from.includes(chosen)) return { blocker: `${label}: Heizkosten stehen in zwei Quellen (${from.map((s) => SOURCES[s]).join(' und ')}). Bitte eine auswählen (heating_source).` };
  return { note: `${label}: Heizkosten nur aus ${SOURCES[chosen]} gerechnet, die andere Quelle zählt nicht.` };
}

/**
 * entered: the allocatable items of the unit, also those the agreement leaves out. heating: whether a heating item has to be there.
 * Only for a flat or shop; a person may overrule it with a reason. → reasons
 */
function missingCosts(unit, statements, entered, heating) {
  if (!unit.statement_required) return [];
  const confirm = 'Posten nachtragen oder bei der Freigabe mit Grund bestätigen.';
  const complete = new Set(statements.filter((s) => s.status === 'complete' && s.source !== 'meter').map((s) => s.source));
  const out = [...complete].filter((source) => !entered.some((i) => i.source === source))
    .map((source) => `${unit.label}: Die Abrechnung (${SOURCES[source]}) hat keinen umlagefähigen Posten. ${confirm}`);
  if (heating && statements.length && !entered.some((i) => ['heating', 'combined_heating'].includes(i.cost_type))) {
    out.push(`${unit.label}: Heizkosten werden abgerechnet, aber es ist kein Heizkostenposten erfasst. ${confirm}`);
  }
  return out;
}

module.exports = { HEATING_GROUP, SOURCES, sourcesOf, oneSource, sourceChoice, missingCosts };
