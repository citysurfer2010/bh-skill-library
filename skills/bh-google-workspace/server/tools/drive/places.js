'use strict';
const { err, okJson } = require('../../lib/gapi.js');
const places = require('../../lib/drive-places.js');
const { toBlockSet, refuseProtectedFile } = require('../../lib/protected-drives.js');

module.exports = {
  name: 'drive_places',
  description: 'Wurzelordner der Immobilien des aufrufenden Nutzers in Drive (je Wurzel ein Ordner pro Immobilie). action get liest die Liste [{id, label}], action set ersetzt sie vollständig (roots mit Drive-Ordner-Ids; leere Liste löscht). Gilt nur für den eigenen Login, wird von drive_filing_target benutzt.',
  inputSchema: { type: 'object', required: ['action'], properties: {
    action: { type: 'string', enum: ['get', 'set'] },
    roots: { type: 'array', items: { type: 'object', required: ['id'], properties: { id: { type: 'string', description: 'Drive-Ordner-Id' }, label: { type: 'string', description: 'Anzeigename' } } }, description: 'Nur für set: die neue vollständige Liste' },
  } },
  handler: async ({ action, roots, _blockProtectedDrives }) => {
    const block = toBlockSet(_blockProtectedDrives);
    if (action === 'get') { const list = []; for (const r of places.get()) { if (!(await refuseProtectedFile(r.id, block))) list.push(r); } return okJson({ roots: list }); }
    if (action !== 'set') return err('Fehler: action muss get oder set sein.');
    if (!Array.isArray(roots)) return err('Fehler: roots fehlt (Liste von {id, label}).');
    for (const r of roots) { const refused = await refuseProtectedFile(r?.id, block); if (refused) return refused; }
    return okJson({ roots: places.set(roots) });
  },
};
