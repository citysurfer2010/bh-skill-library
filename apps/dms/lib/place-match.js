'use strict';
/**
 * The property a mail subject or file name names, matched against the flats of the finance app (21.12.2026). Such texts have no house
 * number or flat and are sloppy: „WP Musterstrasse“, „HGA Muster Tor“, „Muster ETV“, „ue“ for „ü“, typos. Umlauts and ß are folded, one
 * typo is allowed in a longer street name, a street without its ending counts last. Only when exactly one building is meant.
 */
const ENDING = /(str|weg|allee|platz|gasse|ring|damm|ufer|tor)$/;
const NUMBER = /^\d{1,3}[a-z]?$/;
// „Wohnung Nr. 12“, „Whg.-Nr. 12“, „Einheit Nr. 12“, „WE-Nr.: 12“ → „we 12“
const FLAT = /\b(?:wohnung(?:s)?|whg|einheit|we)\b\.?[\s.-]*(?:(?:nr|nummer)\b\.?)?[\s:#-]*(?=\d)/g;
// a flat named in a way not understood: then no flat is assumed
const OTHER_FLAT = /\b(?:wohnung\w*|whg\w*|\w*einheit|apartment|appartement|app)\b[\s.:#-]*(?:(?:nr|nummer|no)\b[\s.:#-]*)?\d/;

/** „Musterstraße 3a“ and „muster strasse 3a“ → ["muster", "str", "3a"] / ["musterstr", "3a"] */
const tokens = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/stra?s{0,3}e(?![a-z])|str\./g, 'str ').replace(FLAT, 'we ').replace(/([a-z])(?=\d)/g, '$1 ').split(/[^a-z0-9]+/).filter(Boolean);

/** Edits between a and b (swapped neighbours count as one) */
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Units of the finance app [{ unit_key, label: "Musterstraße 3a, WE 27" }] → buildings by street and number */
function buildings(units) {
  const out = new Map();
  for (const u of units) {
    const street = String(u.label || '').split(',')[0].replace(/\s+WE\s*\d+.*$/i, '').trim();
    const words = tokens(street); const number = words.length > 1 && NUMBER.test(words.at(-1)) ? words.pop() : '';
    if (!words.length) continue;
    const key = `${words.join('')} ${number}`;
    if (!out.has(key)) out.set(key, { street, name: words.join(''), words: words.length, number, units: [] });
    out.get(key).units.push(u);
  }
  return [...out.values()];
}

/** How well the text names the building: 3 exactly, 2 with a typo, 1 by the street without its ending, 0 not */
function rank(b, text, loose) {
  let best = 0;
  const stem = b.name.replace(ENDING, '');
  for (let i = 0; i < text.length; i++) {
    for (let n = 1; n <= b.words + 1 && i + n <= text.length; n++) {
      const next = text[i + n];
      if (b.number && NUMBER.test(next || '') && next !== b.number) continue; // another house of the street
      const slice = text.slice(i, i + n); if (slice.some((t) => NUMBER.test(t))) break;
      const part = slice.join('');
      const off = Math.abs(part.length - b.name.length) > 2 ? 9 : distance(part, b.name);
      if (!off) return 3;
      if (loose && off <= (b.name.length >= 14 ? 2 : b.name.length >= 8 ? 1 : 0)) best = 2;
    }
    const after = text[i + 1] || ''; // „Muster ETV“, not „Muster Str 9“ (the full street was looked at above)
    if (!best && stem !== b.name && stem.length >= 5 && text[i] === stem && !ENDING.test(after) && !NUMBER.test(after)) best = 1;
  }
  return best;
}

/**
 * → null (none or several buildings) | { unit } | { building: street, when several flats of it could be meant } | { unsure: true } when
 * only the street without its ending fits („Linden Apotheke“ is no Lindenweg). loose: typos allowed (mail subject, file name).
 */
function match(units, text, { loose = false } = {}) {
  const words = tokens(text);
  const ranked = buildings(units).map((b) => ({ ...b, rank: rank(b, words, loose) })).filter((b) => b.rank);
  const top = Math.max(0, ...ranked.map((b) => b.rank));
  const hits = ranked.filter((b) => b.rank === top);
  if (hits.length !== 1) return null;
  if (top === 1) return { unsure: true };
  const flat = words.findIndex((w, i) => w === 'we' && /^\d+$/.test(words[i + 1] || ''));
  if (flat < 0 && OTHER_FLAT.test(String(text).toLowerCase())) return null;
  const own = flat < 0 ? hits[0].units : hits[0].units.filter((u) => new RegExp(`\\bWE\\s*0*${Number(words[flat + 1])}\\b`, 'i').test(u.label));
  return own.length === 1 ? { unit: own[0] } : own.length ? { building: hits[0].street } : null;
}

module.exports = { match, tokens, distance, ENDING, NUMBER };
