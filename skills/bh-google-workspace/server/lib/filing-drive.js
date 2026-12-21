/** Drive access of the filing rules (21.12.2026): subfolders of a folder (all pages) and a new folder. Tests hand in a fake instead. */
'use strict';
const gapi = require('./gapi.js');
const { dropBlocked } = require('./protected-drives.js');

const FOLDER = 'application/vnd.google-apps.folder';
const fail = (what, r) => new Error(`${what} Fehler ${r.status}: ${r.data?.error?.message || 'unbekannt'}`);

/** → [{ id, name }] */
async function children(folderId, blockSet) {
  const out = []; let pageToken = '';
  do {
    const q = `'${folderId}' in parents and trashed=false and mimeType='${FOLDER}'`;
    const r = await gapi.gapiJSON('GET', `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&pageSize=200&orderBy=name&supportsAllDrives=true&includeItemsFromAllDrives=true`
      + `&fields=${encodeURIComponent('nextPageToken,files(id,name,driveId)')}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`);
    if (r.status !== 200) throw fail('Ordner lesen', r);
    out.push(...(r.data.files || [])); pageToken = r.data.nextPageToken || '';
  } while (pageToken);
  return dropBlocked(out, blockSet).map(({ id, name }) => ({ id, name }));
}

/** → { id, name } */
async function create(name, parentId) {
  const r = await gapi.gapiJSON('POST', 'https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&fields=id,name', { name, mimeType: FOLDER, parents: [parentId] });
  if (r.status !== 200) throw fail('Ordner anlegen', r);
  return { id: r.data.id, name: r.data.name };
}

/** The drive of one call: folders of protected Shared Drives (set handed in by the gateway) stay invisible. */
const forCall = (blockSet) => ({ children: (id) => children(id, blockSet), create });

module.exports = { children, create, forCall };
