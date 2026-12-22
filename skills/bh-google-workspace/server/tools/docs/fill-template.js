'use strict';
const gapi = require('../../lib/gapi.js');
const { plan } = require('../../lib/doc-template.js');
const { fit } = require('../../lib/letter-fit.js');
const { toBlockSet, refuseProtectedFile } = require('../../lib/protected-drives.js');

module.exports = {
  name: 'docs.fillTemplate',
  description: 'Makes a document from a template (Google Doc with {{Name}} placeholders): copies it, puts in all values at once and returns the link. The text need not be read or written. With a missing value nothing is made and the missing names come back. The template itself stays as it is.',
  inputSchema: { type: 'object', required: ['templateId', 'values'], properties: {
    templateId: { type: 'string', description: 'Google Doc ID of the template' },
    values: { type: 'object', description: 'Value per placeholder; an empty text leaves the place empty' },
    name: { type: 'string', description: 'File name; default: name of the template' },
    parentId: { type: 'string', description: 'Drive folder of the new document; default: the folder of the template' },
    letter: { type: 'boolean', description: 'Letter by post: puts the address into the window for LetterXpress' },
  } },
  handler: async ({ templateId, values, name, parentId, letter, _blockProtectedDrives }) => {
    if (!templateId || !values || typeof values !== 'object' || Array.isArray(values)) return gapi.err('templateId und values (Objekt) sind Pflicht.');
    const block = toBlockSet(_blockProtectedDrives);
    const refused = (await refuseProtectedFile(templateId, block)) || (await refuseProtectedFile(parentId, block));
    if (refused) return refused;
    const url = (id) => `https://docs.googleapis.com/v1/documents/${encodeURIComponent(id)}`;
    const doc = await gapi.gapiJSON('GET', url(templateId));
    if (doc.status !== 200) return gapi.apiErr('docs.fillTemplate (Vorlage)', doc.status, doc.data);
    const { requests, missing, unused } = plan(doc.data, values);
    if (missing.length) return gapi.err(`Nicht erstellt, es fehlen Werte: ${missing.join(', ')}`);
    const files = 'https://www.googleapis.com/drive/v3/files';
    const copy = await gapi.gapiJSON('POST', `${files}/${encodeURIComponent(templateId)}/copy?supportsAllDrives=true&fields=id,name,webViewLink`, { name: String(name || doc.data.title).slice(0, 200), ...(parentId ? { parents: [parentId] } : {}) });
    if (copy.status !== 200) return gapi.apiErr('docs.fillTemplate (Kopie)', copy.status, copy.data);
    const { id } = copy.data;
    const done = requests.length ? await gapi.gapiJSON('POST', `${url(id)}:batchUpdate`, { requests }) : { status: 200 };
    if (done.status !== 200) { // a half-filled copy helps nobody
      await gapi.gapiJSON('PATCH', `${files}/${id}?supportsAllDrives=true`, { trashed: true });
      return gapi.apiErr('docs.fillTemplate (Werte)', done.status, done.data);
    }
    const misfit = letter ? await fit(gapi, id) : '';
    return gapi.okJson({ id, name: copy.data.name, link: copy.data.webViewLink, filled: requests.length, ...(unused.length ? { unused } : {}), ...(misfit ? { hint: misfit } : {}) });
  },
};
