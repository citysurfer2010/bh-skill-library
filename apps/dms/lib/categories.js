'use strict';
/**
 * Categories of the DMS (21.12.2026): main category → sub category, as data. The sub categories under „Immobilien“ are
 * the filing kinds inside a property folder (same keys as Zottel's property-folder.js); the rest is filed under
 * „DMS Ablage/<Hauptkategorie>/<Jahr>“. A new category is a row, not code.
 */
const SEED = [
  ['immobilien', 'Immobilien', [['rechnung', 'Rechnungen'], ['vertrag', 'Verträge (Strom, Internet, Versicherung)'], ['weg', 'WEG-Verwaltung (Schreiben, Rundschreiben)'], ['etv_protokoll', 'Eigentümerversammlung (Einladung, Protokoll)'],
    ['hausgeld', 'Hausgeldabrechnung'], ['wirtschaftsplan', 'Wirtschaftsplan'], ['betriebskosten', 'Betriebskostenabrechnung (WEG)'], ['nebenkosten', 'Nebenkostenabrechnung an Mieter'], ['mieter', 'Vermietung / Mieter'], ['sanierung', 'Sanierung / Instandhaltung'], ['steuer', 'Finanzamt / Steuer'], ['grundsteuer', 'Grundsteuer'],
    ['darlehen', 'Finanzierung / Darlehen'], ['kontoauszug', 'Kontoauszüge Mietkonto'], ['notar', 'Notar / Kaufvertrag'], ['teilungserklaerung', 'Teilungserklärung'], ['energieausweis', 'Energieausweis'],
    ['grundbuch', 'Grundbuch'], ['grundriss', 'Grundriss'], ['bewertung', 'Bewertung / Gutachten'], ['bilder', 'Bilder'], ['sonstiges', 'Sonstiges']]],
  ['gesundheit', 'Gesundheit', [['g_arzt', 'Arzt- und Zahnarztrechnungen'], ['g_rezept', 'Rezepte / Apotheke'], ['g_bescheid', 'Erstattungen / Bescheide PKV und Beihilfe'], ['g_befund', 'Befunde / Atteste']]],
  ['versicherung', 'Versicherungen', [['v_police', 'Policen / Verträge'], ['v_beitrag', 'Beitragsrechnungen'], ['v_schaden', 'Schadensfälle'], ['v_post', 'Schreiben']]],
  ['steuern', 'Steuern', [['s_bescheid', 'Steuerbescheide'], ['s_erklaerung', 'Steuererklärungen'], ['s_beleg', 'Belege / Bescheinigungen']]],
  ['finanzen', 'Bank und Finanzen', [['f_konto', 'Kontoauszüge'], ['f_kredit', 'Kredite'], ['f_depot', 'Depot / Anlagen'], ['f_post', 'Schreiben der Bank']]],
  ['haushalt', 'Haushalt und Verträge', [['h_energie', 'Strom / Gas / Wasser'], ['h_telekom', 'Telefon / Internet / Rundfunk'], ['h_abo', 'Abos / Mitgliedschaften'], ['h_rechnung', 'Rechnungen / Käufe'], ['h_garantie', 'Garantien / Anleitungen']]],
  ['fahrzeug', 'Fahrzeuge', [['k_rechnung', 'Werkstatt / Rechnungen'], ['k_papiere', 'Fahrzeugpapiere / Zulassung'], ['k_versicherung', 'Kfz-Versicherung / Steuer']]],
  ['familie', 'Familie und Schule', [['fa_schule', 'Schule / Kita'], ['fa_urkunde', 'Urkunden / Ausweise'], ['fa_post', 'Schreiben']]],
  ['arbeit', 'Arbeit', [['a_gehalt', 'Gehaltsabrechnungen'], ['a_vertrag', 'Arbeitsverträge'], ['a_bescheinigung', 'Bescheinigungen']]],
  ['behoerden', 'Behörden', [['b_bescheid', 'Bescheide'], ['b_post', 'Schreiben']]],
  ['sonstiges_main', 'Sonstiges', [['x_sonstiges', 'Sonstiges']]],
];
const TYPES = ['Rechnung', 'Gutschrift', 'Mahnung', 'Vertrag', 'Police', 'Bescheid', 'Kontoauszug', 'Abrechnung', 'Angebot', 'Brief', 'Protokoll', 'Quittung / Beleg', 'Bescheinigung', 'Urkunde', 'Foto', 'Sonstiges'];

function seed(conn) {
  // labels and order follow the code; a category added by hand in the database stays
  const ins = conn.prepare('INSERT INTO categories (code, label, parent, sort) VALUES (?, ?, ?, ?) ON CONFLICT(code) DO UPDATE SET label = excluded.label, parent = excluded.parent, sort = excluded.sort');
  SEED.forEach(([code, label, subs], i) => { ins.run(code, label, null, i); subs.forEach(([c, l], j) => ins.run(c, l, code, j)); });
}

/** [{ code, label, subs: [{ code, label }] }] */
function tree(conn = require('./db').getDb()) {
  const rows = conn.prepare('SELECT code, label, parent FROM categories ORDER BY sort, label').all();
  return rows.filter((r) => !r.parent).map((m) => ({ code: m.code, label: m.label, subs: rows.filter((r) => r.parent === m.code).map(({ code, label }) => ({ code, label })) }));
}
const parentOf = (code, conn = require('./db').getDb()) => conn.prepare('SELECT parent FROM categories WHERE code = ?').get(String(code || ''))?.parent;
const labelOf = (code, conn = require('./db').getDb()) => conn.prepare('SELECT label FROM categories WHERE code = ?').get(String(code || ''))?.label || '';

/** Lines for the model: "immobilien/rechnung = Immobilien: Rechnungen" */
const promptLines = () => tree().flatMap((m) => m.subs.map((s) => `${m.code}/${s.code} = ${m.label}: ${s.label}`)).join('\n');

module.exports = { seed, tree, parentOf, labelOf, promptLines, TYPES, SEED };
