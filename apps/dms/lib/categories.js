'use strict';
/**
 * Main categories of the DMS (21.12.2026, docs/METADATA.md): as data (table categories). The document types per category
 * are in doc-types.js. The Drive folder is computed from category + type + reference (filing.js), no longer a sub category.
 */
const SEED = [['immobilien', 'Immobilien'], ['gesundheit', 'Gesundheit'], ['steuern', 'Steuer'], ['versicherung', 'Versicherung'], ['fahrzeug', 'Fahrzeug'], ['familie', 'Familie'], ['finanzen', 'Finanzen'], ['sonstiges_main', 'Sonstiges']];
// Codes of the first version (main and sub categories); gone with the METADATA.md decision. Categories added by hand are not in this list and stay.
const LEGACY = ['haushalt', 'arbeit', 'behoerden', 'rechnung', 'vertrag', 'weg', 'etv_protokoll', 'hausgeld', 'wirtschaftsplan', 'betriebskosten', 'nebenkosten', 'mieter', 'sanierung', 'steuer', 'grundsteuer', 'darlehen', 'kontoauszug', 'notar',
  'teilungserklaerung', 'energieausweis', 'grundbuch', 'grundriss', 'bewertung', 'bilder', 'sonstiges', 'g_arzt', 'g_rezept', 'g_bescheid', 'g_befund', 'v_police', 'v_beitrag', 'v_schaden', 'v_post', 's_bescheid', 's_erklaerung', 's_beleg',
  'f_konto', 'f_kredit', 'f_depot', 'f_post', 'h_energie', 'h_telekom', 'h_abo', 'h_rechnung', 'h_garantie', 'k_rechnung', 'k_papiere', 'k_versicherung', 'fa_schule', 'fa_urkunde', 'fa_post', 'a_gehalt', 'a_vertrag', 'a_bescheinigung', 'b_bescheid', 'b_post', 'x_sonstiges'];

function seed(conn) {
  // labels and order follow the code; a category added by hand in the database stays
  const ins = conn.prepare('INSERT INTO categories (code, label, parent, sort) VALUES (?, ?, NULL, ?) ON CONFLICT(code) DO UPDATE SET label = excluded.label, parent = NULL, sort = excluded.sort');
  SEED.forEach(([code, label], i) => ins.run(code, label, i));
}
/** After the takeover of old documents (legacy-migrate.js): the former sub categories are document types now. */
function dropLegacy(conn) {
  // what a person made by hand under an old main category does not go with it: it becomes a main category of its own
  const old = LEGACY.map(() => '?').join(', ');
  conn.prepare(`UPDATE categories SET parent = NULL WHERE parent IN (${old}) AND code NOT IN (${old})`).run(...LEGACY, ...LEGACY);
  const del = conn.prepare('DELETE FROM categories WHERE code = ?');
  for (const code of LEGACY) del.run(code);
}

/** [{ code, label, types: [{ code, label, … }] }] */
function tree(conn = require('./db').getDb()) {
  const docTypes = require('./doc-types');
  return conn.prepare('SELECT code, label FROM categories WHERE parent IS NULL ORDER BY sort, label').all().map((m) => ({ ...m, types: docTypes.forCategory(m.code) }));
}
const exists = (code, conn = require('./db').getDb()) => !!conn.prepare('SELECT 1 FROM categories WHERE code = ? AND parent IS NULL').get(String(code || ''));
const labelOf = (code, conn = require('./db').getDb()) => conn.prepare('SELECT label FROM categories WHERE code = ?').get(String(code || ''))?.label || '';

module.exports = { seed, dropLegacy, tree, exists, labelOf, SEED, LEGACY };
