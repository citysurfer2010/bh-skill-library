/**
 * Matching of folder names for the filing rules (21.12.2026): text is compared without case, ß, "Str." and numbering,
 * levels are found by keywords, a property by street, number and flat (WE). Pure functions, no Drive access.
 */
'use strict';

const plain = (s) => String(s || '').normalize('NFC').toLowerCase().replace(/ß/g, 'ss').replace(/str\.(?=\s|,|$)/g, 'strasse').replace(/straße/g, 'strasse')
  .replace(/\b(wohnung|whg\.?|wohneinheit)\s*(nr\.?)?\s*(?=\d)/g, 'we ');
const label = (name) => plain(name).replace(/^[#\d_\s.-]+/, '');
const tokens = (s) => plain(s).split(/[^\p{L}\d]+/u).filter((t) => t.length > 1 || /\d/.test(t));
const WE = /\bwe\s*0*\d+(?:\s*(?:[+&/]|und)\s*(?:we\s*)?0*\d+(?![\p{L}\d]))*/gu;
const weOf = (s) => (plain(s).match(WE) || []).flatMap((w) => w.match(/\d+/g)).map((n) => n.replace(/^0+/, ''));

/** First folder whose name (without numbering) contains one of the words. */
const pick = (folders, words) => folders.find((f) => words.some((w) => label(f.name).includes(plain(w))));

/** A part of an address that starts with the street: name, then the house number („3“, „3a“, „1-3“). */
const HOUSE = /^\s*(\p{L}[\p{L}\s.'-]*?)[\s.]*(\d{1,4}(?!\d)(?:\s?\p{L}(?![\p{L}\d]))?(?:\s*[-–/+]\s*\d{1,4}\p{L}?)*)/u;
/** „12345, Musterstadt, Muster Str. 3 a, WE 5“ → „musterstrasse|3a“ (flat and postcode aside), '' without street and number */
function houseOf(s) {
  const text = plain(s).replace(/str(?!\p{L})\.?/gu, 'strasse ').replace(WE, ' ').replace(/(?<!\d)\d{5}(?!\d)/g, ' ');
  const hit = text.split(/[,;|_]/).map((part) => HOUSE.exec(part)).find(Boolean);
  return hit ? `${hit[1].replace(/[^\p{L}]/gu, '')}|${hit[2].replace(/\s/g, '').replace(/–/g, '-')}` : '';
}

/**
 * Property folder for a free text like "Musterstr. 1, WE 05a" → { folder } | { none } | { unclear: [folder] }. Street and house number
 * have to be the same; several folders of the house are told apart by the flat number only. Folders with # are no properties.
 */
function bestProperty(folders, query) {
  const house = houseOf(query); const want = weOf(query);
  const overlaps = (f) => weOf(f.name).some((w) => want.includes(w));
  // a folder of another flat is no candidate
  const fit = folders.filter((f) => !f.name.startsWith('#') && house && houseOf(f.name) === house && (!want.length || !weOf(f.name).length || overlaps(f)));
  const flat = fit.filter(overlaps);
  const best = flat.length ? flat : fit;
  if (!best.length) return { none: true };
  return best.length === 1 ? { folder: best[0] } : { unclear: best };
}

/** Parts of a name that alone say nothing about who is meant. */
const PARTICLES = new Set(['von', 'van', 'de', 'der', 'den', 'zu', 'zum', 'zur', 'vom']);
/**
 * Folders of a tenancy for a name → { full: every part of the name is in the folder's name, near: only some are }. Words end at any
 * letter or digit of any alphabet; a shared particle is no hit at all.
 */
function tenants(folders, name) {
  const parts = tokens(name).filter((t) => t !== 'und');
  const solid = parts.filter((t) => !PARTICLES.has(t));
  if (!solid.length) return { full: [], near: [] };
  const has = (f, part) => new RegExp(`(?<![\\p{L}\\d])${part}(?![\\p{L}\\d])`, 'u').test(plain(f.name));
  const full = folders.filter((f) => parts.every((p) => has(f, p)));
  return { full, near: folders.filter((f) => !full.includes(f) && solid.some((p) => has(f, p))) };
}

module.exports = { plain, label, tokens, weOf, pick, bestProperty, tenants };
