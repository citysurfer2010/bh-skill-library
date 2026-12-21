/**
 * The one source of the filing rules for property documents (21.12.2026, „Ablage-Regeln zentral“): which kind of document goes
 * into which subfolder of a property folder, and how a file is named. Described in BUSINESS_LOGIC.md („Immobilienordner in Drive“).
 * Apps (DMS, Zottel, Buddys) ask the tools google_drive_filing_rules / google_drive_filing_target and keep no copy.
 */
'use strict';
const filingTarget = require('./filing-target.js');

// One level of the path: make = name for a new folder (numbering of the template #_Vorlage), words = keywords to find older folders.
const lv = (make, ...words) => ({ make, words });
const OBJ = lv('01_Objektunterlagen', 'objektunterlagen');
const BOOKS = lv('07_Buchhaltung', 'buchhaltung');
const FIN = lv('02_Finanzierung', 'finanzierung');

/** kind → path (levels below the property folder), what belongs there, fallback kind when the level is missing (not when folders are made) */
const KINDS = {
  rechnung: { path: [BOOKS, lv('01_Rechnungen', 'rechnung')], what: 'Rechnungen: Handwerker, Reinigung, Strom, Schlüssel, Grundbuchamt, Makler, Plattformen' },
  kontoauszug: { path: [BOOKS, lv('02_Kontoauszüge', 'kontoausz')], what: 'Kontoauszüge des Mietkontos' },
  vertrag: { path: [BOOKS, lv('03_Verträge', 'vertr')], what: 'Laufende Verträge: Internet, Strom, Rundfunkbeitrag, Versicherung', fallback: 'sonstiges' },
  darlehen: { path: [FIN, lv('02_Finanzierungsvertrag', 'finanzierungsvertrag', 'darlehn', 'darlehen', 'vertr')], what: 'Darlehens- und Finanzierungsverträge, Bankschreiben zum Kredit' },
  darlehen_kontoauszug: { path: [FIN, lv('03_Kontoauszüge', 'kontoausz')], what: 'Kontoauszüge des Darlehens' },
  notar: { path: [lv('03_Notar', 'notar'), lv('01_Kaufvertrag', 'kaufvertrag')], what: 'Kaufvertrag, Notarschreiben, Kaufpreisfälligkeit' },
  steuer: { path: [lv('04_Finanzamt_Steuer', 'finanzamt', 'steuer')], what: 'Schreiben des Finanzamts, Grunderwerbsteuer, Steuerbescheide zur Wohnung' },
  weg: { path: [lv('05_WEG-Verwaltung', 'weg')], what: 'Schreiben der WEG-Verwaltung: Einladungen, Hausgeld-Lastschrift, Rundschreiben' },
  etv_protokoll: { path: [OBJ, lv('02_Eigentümerversammlungsprotokolle', 'eigentümerversammlung', 'etv')], what: 'Einladungen und Protokolle der Eigentümerversammlung' },
  hausgeld: { path: [OBJ, lv('03_Hausgeldabrechnungen, Wirtschaftspläne', 'hausgeld', 'wirtschaftsplan')], what: 'Hausgeldabrechnungen, Wirtschaftspläne, Betriebskostenabrechnung der WEG, Heizkostenabrechnung des Messdienstes (Techem, ista, Brunata) zur Wohnung' },
  teilungserklaerung: { path: [OBJ, lv('01_Teilungserklärung', 'teilungserkl')], what: 'Teilungserklärung und Nachträge' },
  energieausweis: { path: [OBJ, lv('04_Energieausweis', 'energieausweis')], what: 'Energieausweis' },
  grundbuch: { path: [OBJ, lv('05_Grundbuchauszug', 'grundbuch')], what: 'Grundbuchauszüge' },
  grundriss: { path: [OBJ, lv('06_Grundriss', 'grundriss')], what: 'Grundrisse, Wohnflächenberechnung' },
  grundsteuer: { path: [OBJ, lv('07_Grundsteuer', 'grundsteuer')], what: 'Grundsteuerwert, Messbetrag, Grundsteuerbescheide' },
  bilder: { path: [OBJ, lv('08_Bilder', 'bilder')], what: 'Fotos und Videos der Wohnung' },
  bewertung: { path: [OBJ, lv('09_Immobilienbewertung', 'bewertung', 'marktwert')], what: 'Gutachten, Marktwert, Restnutzungsdauer' },
  mieter: { path: [lv('06_Vermietung', 'vermietung')], what: 'Alles zu einem Mieter, im Ordner des Mietverhältnisses (mit tenant), auch Nebenkostenabrechnung an den Mieter' },
  sanierung: { path: [lv('08_Sanierung', 'sanierung')], what: 'Angebote, Planung und Fotos von Sanierung und Instandhaltung (Rechnungen dazu unter rechnung)' },
  sonstiges: { path: [lv('09_Sonstiges', 'sonstiges')], what: 'Was sonst nirgends passt' },
};

const FILE_NAME = {
  pattern: 'JJMMTT_Absender_Art Nummer_Objekt.pdf',
  example: '261106_Beispiel GmbH_Rechnung 4711_WE 05, Musterstraße 1, Berlin.pdf',
  rule: 'Datum = Datum des Dokuments (nicht Eingang). Bezahlte Rechnungen bekommen am Ende „_Paid“, unterschriebene Verträge „_Signed“.',
};
const YEAR_RULE = 'Gibt es im Zielordner einen Jahresordner (z. B. 2026), kommt das Dokument dort hinein, sonst direkt in den Ordner; neue Jahresordner nur mit create.';

/** What the tool google_drive_filing_rules returns. */
function rules() {
  return {
    kinds: Object.entries(KINDS).map(([kind, k]) => ({ kind, path: k.path.map((l) => l.make), what: k.what, fallback: k.fallback || null })),
    fileName: FILE_NAME, year: YEAR_RULE,
    property: 'Die Immobilie ist die, um die es im Dokument geht (Leistungsort, Objekt, WE), nicht die Postanschrift des Empfängers.',
  };
}

/** target({ roots, property, kind, year, tenant, create, drive }) see filing-target.js */
const target = (args) => filingTarget.target({ ...args, kinds: KINDS });

module.exports = { KINDS, FILE_NAME, rules, target };
