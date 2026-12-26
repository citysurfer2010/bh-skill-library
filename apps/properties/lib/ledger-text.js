'use strict';
/** What a payer wrote: the month or purpose a payment is meant for. Plain patterns, no model. */
const NAMES = ['januar', 'februar', 'märz', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'dezember'];
const plain = (s) => String(s || '').toLowerCase().replace(/maerz/g, 'märz');
const SHORT = { jan: 1, feb: 2, mär: 3, mrz: 3, apr: 4, jun: 6, jul: 7, aug: 8, sept: 9, sep: 9, okt: 10, nov: 11, dez: 12 };
const YEAR = '(20\\d\\d|\\d\\d(?![\\d./]))';
// „Familie Mai“ is a name
const NAMED = new RegExp(`(?<![a-zäöü])(?<!(?:familie|fam\\.|herr|frau)\\s)(${NAMES.join('|')})(?![a-zäöü])[\\s./-]*${YEAR}?`);
// short forms only right after „Miete“ and not followed by another word („Miete Jan Beispiel“)
const ABBREVIATED = new RegExp(`miet[a-zäöü]*\\s+(?:für\\s+)?(${Object.keys(SHORT).join('|')})(?![a-zäöü])\\.?\\s*${YEAR}?(?!\\s*[a-zäöü])`);
// „WE 3/25“ is a flat, not March 2025
const FLAT = /(?:\b(?:we|whg|wohnung|einheit|nr|app|zi|zimmer))\.?\s*$/;
const yearly = (year, month) => `${year.length === 2 ? `20${year}` : year}-${String(month).padStart(2, '0')}`;

/** Without a year the one closest to the booking day. */
function nearest(month, day) {
  const year = Number(day.slice(0, 4)); const diff = month - Number(day.slice(5, 7));
  const y = diff > 6 ? year - 1 : diff < -6 ? year + 1 : year;
  return `${y}-${String(month).padStart(2, '0')}`;
}

/** → { month } | { kind, year } | { kind } | null */
function wishOf(text, day) {
  const s = plain(text);
  // a rent that only mentions the costs („Miete und Nebenkosten“, „Miete inkl. Strom“) is rent
  const costs = !/miet/.test(s) || /abrechnung|nachzahlung/.test(s);
  const utility = costs && /(?:neben|betriebs|heiz)kosten(?:abrechnung|nachzahlung)?[\s-]*(?:abrechnung|nachzahlung)?\s*(20\d\d)|\bnk[\s-]*(?:abrechnung|nachzahlung)?\s*(20\d\d)/.exec(s);
  if (utility) return { kind: 'utility_back', year: Number(utility[1] || utility[2]) };
  if (costs && /\bstrom(?:kosten)?\b/.test(s)) return { kind: 'electricity' };
  const named = NAMED.exec(s) || ABBREVIATED.exec(s);
  if (named) {
    const month = SHORT[named[1]] || NAMES.indexOf(named[1]) + 1;
    return { month: named[2] ? yearly(named[2], month) : nearest(month, day) };
  }
  // a date like 03.05.2026 is no month: nothing of digits or dots may stand before
  const numeric = /miet[a-zäöü]*[^0-9]{0,12}(?<![\d./])(0?[1-9]|1[0-2])\s?[/.]\s?(20\d\d|\d\d)(?![\d./])/.exec(s);
  if (numeric && !FLAT.test(numeric[0].slice(0, numeric[0].search(/\d/)))) return { month: yearly(numeric[2], numeric[1]) };
  return null;
}

const words = (s) => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').split(/[^a-z0-9]+/).filter(Boolean);
/** The full name of a person (every part of it, at least two) stands in the text. */
function nameIn(name, text) {
  const parts = words(name); const have = new Set(words(text));
  return parts.length >= 2 && parts.every((p) => have.has(p));
}

module.exports = { wishOf, nameIn };
