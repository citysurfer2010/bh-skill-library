'use strict';
/**
 * Invoice kinds (21.12.2026): reusable categories with their own follow-up. A kind has claim targets (where the
 * invoice is handed in for money back). "Krankenkasse" is the first: PKV and Beihilfe. New kinds are rows, not code:
 * add them to SEED (or the table) with a hint for the model, keywords and targets.
 */
const SEED = [
  { code: 'medical', label: 'Krankenkasse', person_label: 'Patient', sort: 1,
    hint: 'medical invoices: doctor, dentist, hospital, pharmacy, therapist, lab, Heilpraktiker, medical aids (GOÄ, GOZ)',
    keywords: 'goä|goz|zahnarzt|zahnärzt|arztpraxis|ärztin|arzt |klinik|krankenhaus|apotheke|physiotherap|ergotherap|logopäd|heilpraktiker|labor|radiolog|orthopäd|kieferorthopäd|psychotherap|hebamme|sanitätshaus|patient',
    targets: [['pkv', 'PKV', 1], ['beihilfe', 'Beihilfe', 2]] },
];

/** Creates the seeded kinds and targets once; never overwrites changes made later. */
function seed(conn) {
  const kind = conn.prepare('INSERT OR IGNORE INTO invoice_kinds (code, label, hint, keywords, person_label, sort) VALUES (?, ?, ?, ?, ?, ?)');
  const target = conn.prepare('INSERT OR IGNORE INTO claim_targets (code, kind, label, sort) VALUES (?, ?, ?, ?)');
  for (const k of SEED) {
    kind.run(k.code, k.label, k.hint, k.keywords, k.person_label, k.sort);
    for (const [code, label, sort] of k.targets) target.run(code, k.code, label, sort);
  }
}

const db = () => require('./db').getDb();
/** conn: during the migration, before getDb() is ready. */
function all(conn = db()) {
  const targets = conn.prepare('SELECT * FROM claim_targets ORDER BY sort, label').all();
  return conn.prepare('SELECT * FROM invoice_kinds ORDER BY sort, label').all().map((k) => ({ ...k, targets: targets.filter((t) => t.kind === k.code) }));
}
const exists = (code) => !!db().prepare('SELECT 1 FROM invoice_kinds WHERE code = ?').get(code);
const targetsOf = (code) => db().prepare('SELECT * FROM claim_targets WHERE kind = ? ORDER BY sort').all(code);

/** The kind an invoice text clearly belongs to by its keywords, or ''. */
function byKeywords(text, conn) {
  const t = ` ${String(text || '').toLowerCase()} `;
  const hit = all(conn).find((k) => k.keywords && k.keywords.split('|').some((w) => w && t.includes(w)));
  return hit ? hit.code : '';
}

/** For the model's prompt: one line per kind. */
const promptLines = () => all().map((k) => `"${k.code}" = ${k.hint}`).join('; ');

module.exports = { seed, all, exists, targetsOf, byKeywords, promptLines, SEED };
