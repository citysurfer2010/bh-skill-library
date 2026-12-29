'use strict';
/**
 * Where to sign: the signature lines of a PDF with their place, and whose they probably are (the label below them).
 * A hint, never a certainty.
 */
const { words } = require('./names.js');

const RULE = /_{6,}|\.{15,}/;
const LABEL = /unterschrift|signature|signatur/i;
const ROLES = { mieter: /\bmieter(in)?\b|\btenant\b/i, vermieter: /\bvermieter(in)?\b|\blandlord\b/i };
const BELOW = 40; // points: how far under a line its label stands

const roleOf = (signer) => (/vermiet|landlord/i.test(signer.role || '') ? 'vermieter' : /miet|tenant/i.test(signer.role || '') ? 'mieter' : '');
const surname = (name) => words(name).at(-1) || '';
const overlaps = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0;

/** → the places to sign of one page: { x0, x1, y (bottom edge, from the top), label } */
function places(page) {
  const all = page.lines.flatMap((l) => l.words);
  const rules = all.filter((w) => RULE.test(w.t));
  const labelOf = (place) => all.filter((w) => !RULE.test(w.t) && w.y0 >= place.y - 8 && w.y0 <= place.y + BELOW && overlaps(w, { x0: place.x0 - 10, x1: place.x1 + 10 })).map((w) => w.t).join(' ');
  if (rules.length) return rules.map((w) => ({ x0: w.x0, x1: w.x1, y: w.y1 })).map((p) => ({ ...p, label: labelOf(p) }));
  // no drawn line: the space above a label
  return all.filter((w) => LABEL.test(w.t)).map((w) => ({ x0: w.x0, x1: w.x0 + 150, y: w.y0 - 2, label: page.lines.find((l) => l.words.includes(w)).words.map((x) => x.t).join(' ') }));
}

/**
 * Exactly one person per line or nobody: first and last name, then a surname only one signer has, then a role only one
 * signer has. → { i, sure } | null
 */
function ownerOf(label, signers) {
  const tokens = new Set(words(label));
  const where = (test) => signers.map((s, i) => i).filter((i) => test(signers[i]));
  const byRole = (s) => !!roleOf(s) && ROLES[roleOf(s)].test(label);
  const full = where((s) => words(s.name).length > 1 && tokens.has(words(s.name)[0]) && tokens.has(surname(s.name)));
  if (full.length) return full.length === 1 ? { i: full[0], sure: true } : null;
  const named = where((s) => tokens.has(surname(s.name)));
  if (named.length === 1) return { i: named[0], sure: true };
  const role = (named.length ? named : signers.map((s, i) => i)).filter((i) => byRole(signers[i]));
  return role.length === 1 ? { i: role[0], sure: false } : null;
}

/** → { people: [{ name, fields: [{ page, date, sure, side, x, y, width }] }], unassigned: [page], empty, pages, sizes } */
function signatureFields(pages, signers) {
  const people = signers.map((s) => ({ name: s.name, fields: [] }));
  const unassigned = [];
  pages.forEach((page, p) => {
    for (const place of places(page)) {
      const owner = ownerOf(place.label, signers);
      if (!owner) { unassigned.push(p + 1); continue; }
      const center = (place.x0 + place.x1) / 2;
      people[owner.i].fields.push({
        page: p + 1, date: /datum|date/i.test(place.label), sure: owner.sure, side: center < page.width / 2 ? 'links' : 'rechts',
        x: Math.round(place.x0), y: Math.round(page.height - place.y), width: Math.round(Math.min(Math.max(place.x1 - place.x0, 100), 220)),
      });
    }
  });
  return { people, unassigned: [...new Set(unassigned)], empty: !pages.some((p) => p.lines.length), pages: pages.length, sizes: pages.map((p) => [p.width, p.height]) };
}

module.exports = { signatureFields };
