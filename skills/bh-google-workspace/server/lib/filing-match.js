/**
 * Matching of folder names for the filing rules (21.12.2026): text is compared without case, ß, "Str." and numbering,
 * levels are found by keywords, a property by street, number and flat (WE). Pure functions, no Drive access.
 */
'use strict';

const plain = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/ß/g, 'ss').replace(/str\.(?=\s|,|$)/g, 'strasse').replace(/straße/g, 'strasse')
  .replace(/\b(wohnung|whg\.?|wohneinheit)\s*(nr\.?)?\s*(?=\d)/g, 'we ');
const label = (name) => plain(name).replace(/^[#\d_\s.-]+/, '');
const tokens = (s) => plain(s).split(/[^a-z0-9äöü]+/).filter((t) => t.length > 1 || /\d/.test(t));
const weOf = (s) => (plain(s).match(/\bwe\s*0*(\d+)/g) || []).map((w) => w.replace(/\D/g, '').replace(/^0+/, ''));

/** First folder whose name (without numbering) contains one of the words. */
const pick = (folders, words) => folders.find((f) => words.some((w) => label(f.name).includes(plain(w))));

/** Best property folder for a free text like "Musterstr. 1, WE 05a" → { folder } | { none } | { unclear: [folder] }. Folders with # are no properties. */
function bestProperty(folders, query) {
  const want = tokens(query); const wantWe = weOf(query);
  const scored = folders.filter((f) => !f.name.startsWith('#')).map((f) => {
    const have = new Set(tokens(f.name)); const we = weOf(f.name);
    let score = want.filter((t) => have.has(t) || [...have].some((h) => h.length > 4 && t.length > 4 && (h.startsWith(t) || t.startsWith(h)))).length;
    if (wantWe.length && we.length) score += wantWe.some((w) => we.includes(w)) ? 2 : -3;
    return { f, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  if (!scored.length) return { none: true };
  if (scored[1] && scored[1].score === scored[0].score) return { unclear: scored.filter((x) => x.score === scored[0].score).map((x) => x.f) };
  return { folder: scored[0].f };
}

module.exports = { plain, label, tokens, weOf, pick, bestProperty };
