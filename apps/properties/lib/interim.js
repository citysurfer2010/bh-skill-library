'use strict';
/**
 * Interim reading of a part year: one value each for heating, hot water and cold water. A value replaces exactly the costs
 * of its kind, so nothing counts twice; a combined item without a split belongs to the heating value (and the hot water one).
 * Cold water stands only for what is distributed by consumption: a share by area or by co-ownership is not what the meter read.
 */
const { euro } = require('./format');

const COLD = ['water', 'sewage'];
const NAMES = { heating: 'Heizkosten', hot: 'Warmwasser', cold: 'Kaltwasser' };

function kindOf(item) {
  if (COLD.includes(item.cost_type)) return 'cold';
  if (item.cost_type === 'hot_water') return 'hot';
  if (item.cost_type === 'combined_heating') return 'both';
  return item.heating ? 'heating' : null;
}

/** values: { heating, hot, cold } as given, null where not; heating counts only with the method "reading". */
function reading(values) {
  const base = { heating: 0, hot: 0, cold: 0, shared: 0 };
  const co2 = { heating: 0, hot: 0, shared: 0 };
  const given = (kind) => values[kind] !== null;

  /** Takes a part out of the calculation when a value stands for it. → true */
  function replaces(part) {
    const slot = part.kind === 'both' ? (given('heating') ? 'shared' : null) : part.kind && given(part.kind) && (part.kind !== 'cold' || part.consumption) ? part.kind : null;
    if (!slot) return false;
    base[slot] += part.amount;
    if (slot !== 'cold') co2[slot] += part.co2;
    return true;
  }

  /** What a value may not exceed: the costs it replaces. → messages */
  function invalid() {
    const out = [];
    const tooMuch = (kind, value, limit) => out.push(`${kind} laut Ablesung (${euro(value)}) darf nicht größer als die erfassten Kosten ${euro(limit)} sein.`);
    if (base.shared) {
      const value = (values.heating || 0) + (values.hot || 0); const limit = base.heating + base.hot + base.shared;
      if (value > Math.max(0, limit)) tooMuch('Heizkosten und Warmwasser', value, limit);
    } else for (const kind of ['heating', 'hot']) if (given(kind) && values[kind] > Math.max(0, base[kind])) tooMuch(NAMES[kind], values[kind], base[kind]);
    if (given('cold') && !base.cold && values.cold) out.push('Kaltwasser laut Ablesung: Kein Posten für Wasser oder Entwässerung wird nach Verbrauch verteilt.');
    else if (given('cold') && values.cold > Math.max(0, base.cold)) tooMuch(NAMES.cold, values.cold, base.cold);
    const all = co2.heating + co2.hot + co2.shared; const warm = base.heating + base.hot + base.shared;
    if (all > Math.max(0, warm)) out.push(`Der CO2-Anteil Vermieter (${euro(all)}) ist größer als die erfassten Heizkosten ${euro(warm)}.`);
    return out;
  }

  /** The lines of the values; the landlord's CO2 in the ratio of the value to the costs it replaces. */
  function lines(line, share, without) {
    for (const [kind, type, label] of [['heating', 'heating', 'Heizkosten'], ['hot', 'heating', 'Warmwasser'], ['cold', 'cost', 'Kaltwasser']]) {
      if (!given(kind)) continue;
      const note = kind !== 'cold' && without ? ', bereits ohne CO2-Anteil' : '';
      line(type, `${label} laut Zwischenablesung`, values[kind], null, null, values[kind], `laut Ablesung${note}`);
    }
    if (without) return;
    const groups = base.shared
      ? [['', co2.heating + co2.hot + co2.shared, (values.heating || 0) + (values.hot || 0), base.heating + base.hot + base.shared]]
      : [['', co2.heating, values.heating, base.heating], [' (Warmwasser)', co2.hot, values.hot, base.hot]];
    for (const [suffix, amount, value, of] of groups) {
      if (amount && of && value !== null) line('co2', `CO2-Anteil Vermieter zur Zwischenablesung${suffix}`, -amount, null, null, -share(amount, value, of), `${euro(amount)} × ${euro(value)} / ${euro(of)}`);
    }
  }

  return { replaces, invalid, lines };
}

module.exports = { reading, kindOf };
