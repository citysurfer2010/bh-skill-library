'use strict';
/** Heating costs of a part year by degree days: the weight of a span is the sum of the table's thousandths, day by day per block of months. */
const { days, overlap } = require('./dates');

const PARTS = 8684340; // least common multiple of the block lengths 28, 29, 30, 31 and 92

/** → BigInt, thousandths × PARTS */
function degreeWeight(span, table) {
  let total = 0n;
  for (let year = Number(span.from.slice(0, 4)); year <= Number(span.to.slice(0, 4)); year += 1) {
    for (const row of table) {
      const end = new Date(Date.UTC(year, row.to_month, 0)).toISOString().slice(0, 10);
      const block = { from: `${year}-${String(row.from_month).padStart(2, '0')}-01`, to: end };
      const part = overlap(span, block);
      if (part) total += BigInt(row.permille) * BigInt(days(part.from, part.to)) * BigInt(PARTS / days(block.from, block.to));
    }
  }
  return total;
}

const permille = (weight) => (Number(weight) / PARTS).toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

module.exports = { degreeWeight, permille };
