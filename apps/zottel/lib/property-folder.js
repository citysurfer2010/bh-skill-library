'use strict';
/**
 * The right Drive folder for a document of a property (15.12.2026: "das muss immer leicht gefunden werden").
 * The rules (kinds, subfolders, flat matching, file name, the person's roots) live only in the Google skill:
 * tools google_drive_filing_target and google_drive_filing_rules, skills/bh-google-workspace/BUSINESS_LOGIC.md. Zottel only asks and words the answer.
 */
const gateway = require('./gateway');

function words(r) {
  if (r.code === 'no_roots') return 'Für dich sind keine Immobilienordner hinterlegt. Suche den Ordner mit google_drive_search oder frag, wo das hin soll.';
  if (r.code === 'unknown_kind') return `Fehler: kind muss eins davon sein: ${r.kinds.join(', ')}.`;
  if (r.code === 'not_found') return `${r.problem}. Vorhanden: ${r.available.join('; ')}`;
  if (r.code === 'unclear') return `Mehrere Immobilien passen, bitte genauer (Straße und WE): ${r.candidates.join('; ')}`;
  if (r.code === 'unclear_tenant') return `${r.problem}: ${r.candidates.join('; ')}. Nicht raten, die Person fragen.`;
  if (r.problem) return `Fehler: ${r.problem}`;
  return [`Immobilie: ${r.property.label}`, `Ablage (${r.what}): ${r.path}`, `folderId: ${r.id}`, ...r.notes, `Dateiname: ${r.fileNameRule}`, 'Mail-Anhang ablegen: file_attachment mit messageId, filename, folderId und fileName.'].join('\n');
}

async function find(email, args) {
  const raw = await gateway.callTool(email, 'google_drive_filing_target', { property: args.property, kind: args.kind, year: args.year, tenant: args.tenant });
  const r = JSON.parse(raw);
  if (!r.problem) { const rules = JSON.parse(await gateway.callTool(email, 'google_drive_filing_rules', {})); r.fileNameRule = `${rules.fileName.pattern}, ${rules.fileName.rule} Beispiel: „${rules.fileName.example}“`; }
  return words(r);
}

const DEFINITION = { type: 'function', function: { name: 'property_folder', description: 'Finds the Drive folder where a document of one of the person\'s properties (Immobilie, Wohnung, WE) belongs, and the file name rule. Use it before filing anything about a property. The property is where the service was done or the flat the paper is about (Leistungsort, Objekt), not the postal address of the recipient. The kinds and their folders are defined by the Google tool google_drive_filing_rules.', parameters: { type: 'object', required: ['property', 'kind'], properties: {
  property: { type: 'string', description: 'Street, number and flat as on the document, e.g. "Musterstraße 1, WE 05"' },
  kind: { type: 'string', description: 'Kind of document, e.g. rechnung (invoice), kontoauszug, vertrag, notar, weg, etv_protokoll, hausgeld, steuer, sanierung, mieter, sonstiges. An unknown kind is answered with the full list.' },
  year: { type: 'string', description: 'Year of the document, uses a year folder if there is one' },
  tenant: { type: 'string', description: 'Only for kind mieter: surname of the tenant' },
} } } };

module.exports = { DEFINITION, find };
