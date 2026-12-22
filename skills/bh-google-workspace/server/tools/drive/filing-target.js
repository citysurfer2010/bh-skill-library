'use strict';
const { err, okJson } = require('../../lib/gapi.js');
const { KINDS, target } = require('../../lib/filing-rules.js');
const places = require('../../lib/drive-places.js');
const filingDrive = require('../../lib/filing-drive.js');
const { toBlockSet, refuseProtectedFile } = require('../../lib/protected-drives.js');

module.exports = {
  name: 'drive_filing_target',
  description: 'Findet den Drive-Ordner, in den ein Dokument einer Immobilie gehört: sucht den Immobilienordner (Straße, Nr., WE) unter den Wurzelordnern des Nutzers (drive_places), darin den Unterordner der Art (kind, siehe drive_filing_rules) und einen vorhandenen Jahresordner. Liefert {id, path, property:{key,label}, kind, notes} oder {problem, code} (no_roots, not_found, unclear, unclear_tenant mit candidates, unknown_kind, no_property). Ohne create nur lesend; mit create:true werden fehlende Unterordner und der Jahresordner angelegt (nur wenn der Nutzer das will). Die Immobilie ist die, um die es im Dokument geht, nicht die Postanschrift des Empfängers.',
  inputSchema: { type: 'object', required: ['property', 'kind'], properties: {
    property: { type: 'string', description: 'Straße, Nr. und Wohnung wie im Dokument, z. B. "Musterstraße 3a, WE 27"' },
    kind: { type: 'string', enum: Object.keys(KINDS), description: 'Art des Dokuments (Liste mit Erklärung: drive_filing_rules)' },
    year: { type: 'string', description: 'Jahr des Dokuments, nimmt den Jahresordner, wenn es ihn gibt' },
    tenant: { type: 'string', description: 'Nur für kind mieter: Nachname des Mieters (alle Namensteile müssen im Ordnernamen stehen)' },
    sub: { type: 'string', description: 'Nur für kind mieter: vorhandener Unterordner im Mietverhältnis, z. B. "nebenkosten" (wird nie angelegt)' },
    create: { type: 'boolean', description: 'Fehlende Unterordner und Jahresordner anlegen (Standard: nein, nur lesen)' },
  } },
  handler: async ({ property, kind, year, tenant, sub, create, _blockProtectedDrives }) => {
    if (!KINDS[kind]) return err(`Fehler: kind muss eins davon sein: ${Object.keys(KINDS).join(', ')}.`);
    const block = toBlockSet(_blockProtectedDrives); const roots = [];
    for (const r of places.get()) { if (!(await refuseProtectedFile(r.id, block))) roots.push(r); } // roots in protected drives are skipped, their folders never listed
    return okJson(await target({ roots, drive: filingDrive.forCall(block), property, kind, year, tenant, sub, create: create === true }));
  },
};
