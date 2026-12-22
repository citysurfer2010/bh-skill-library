'use strict';
/** Money by time and share, in whole cents. */
const { days, overlap } = require('./dates');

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

module.exports = { share, monthly, lastDay };
