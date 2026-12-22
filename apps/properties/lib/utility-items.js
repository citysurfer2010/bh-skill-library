'use strict';
/** What one cost item says: its share by the key of the estate, whether its parts fit, and its parts for the calculation. */
const interim = require('./interim');
const { share } = require('./prorate');
const { euro, date } = require('./format');
const { ALLOCATION_KEYS } = require('./model/masters');

const count = (n) => n.toLocaleString('de-DE', { maximumFractionDigits: 4 });
const has = (v) => v !== null && v !== undefined;

/** Total of the whole estate and the share by its key, as a statement has to show them. */
function keyOfItem(i) {
  const complete = has(i.total_cents) && has(i.key_share) && has(i.key_total);
  return { complete, extra: { total_cents: i.total_cents ?? null, allocation_key: i.allocation_key ?? null, key_share: i.key_share ?? null, key_total: i.key_total ?? null },
    way: complete ? `Anlage ${euro(i.total_cents)}, Anteil ${count(i.key_share)} von ${count(i.key_total)}${i.allocation_key ? ` (${ALLOCATION_KEYS[i.allocation_key]})` : ''}; ` : '' };
}

/** A heating part lies between 0 and the amount (a credit: same sign), the landlord's CO2 is never more than the amount. → message | null */
function itemProblem(i) {
  const part = i.heating_part_cents ?? null;
  if (part !== null && (part < Math.min(0, i.amount_cents) || part > Math.max(0, i.amount_cents))) return `Davon Heizung (${euro(part)}) muss zwischen 0,00 € und dem Betrag ${euro(i.amount_cents)} liegen`;
  if (i.co2_landlord_cents > Math.max(0, i.amount_cents)) return `Der CO2-Anteil Vermieter (${euro(i.co2_landlord_cents)}) darf nicht größer als der Betrag ${euro(i.amount_cents)} sein`;
  return null;
}

/**
 * The parts of one cost item of one unit: { kind, label, amount, co2, degrees } — kind: which interim value stands for it,
 * degrees: weighted by degree days instead of days. A combined item is split where its halves are treated differently.
 */
function partsOf(item, method, values, blockers, label) {
  const kind = interim.kindOf(item);
  const co2 = item.co2_deducted ? 0 : item.co2_landlord_cents || 0;
  const degrees = method === 'degree_days' && kind !== 'hot';
  const consumption = item.allocation_key === 'consumption';
  const whole = [{ kind, consumption, label: item.label, amount: item.amount_cents, co2, degrees: degrees && !!item.heating }];
  if (kind !== 'both') return whole;
  const apart = method === 'degree_days' || values.heating !== null || values.hot !== null;
  const unsplit = item.heating_part_cents === null || item.heating_part_cents === undefined;
  if (unsplit) {
    // without a split the heating value stands for the whole item
    if (apart && values.heating === null) blockers.push(`${label}: Der Sammelposten „${item.label}“ braucht eine Aufteilung (davon Heizung).`);
    return [{ ...whole[0], degrees: false }];
  }
  if (!apart) return whole;
  const heat = item.heating_part_cents;
  const heatCo2 = item.amount_cents ? share(co2, heat, item.amount_cents) : 0;
  return [{ kind: 'heating', label: `${item.label}, Anteil Heizung`, amount: heat, co2: heatCo2, degrees },
    { kind: 'hot', label: `${item.label}, Anteil Warmwasser`, amount: item.amount_cents - heat, co2: co2 - heatCo2 }];
}

module.exports = { keyOfItem, itemProblem, partsOf };
