'use strict';
/** The Google Doc behind a letter: our blank letter in the Drive folder "03_Vorlagen", filled by a script; the PDF is made from the copy. */
const gateway = require('./gateway');
const { fail } = require('./errors');

const FOLDER = '03_Vorlagen';
const BLANK = 'Brief Blanko';
const DRAFTS = 'Erstellte Dokumente';
const DOC = 'application/vnd.google-apps.document';
const DIR = 'application/vnd.google-apps.folder';

/** "• Name\n  id: X\n  type — date" → [{ name, id }] */
const entries = (text) => [...String(text).matchAll(/^• (.+)\n\s+id: (\S+)\n\s+(\S+)/gm)].map(([, name, id]) => ({ name, id }));
async function search(user, query) {
  try { return entries(await gateway.callTool(user.email, 'google_drive_search', { query: `${query} and trashed = false`, pageSize: 20 })); } catch (e) { throw fail(`Google Drive antwortet nicht: ${e.message}`.slice(0, 300), 502); }
}
async function only(user, query, what) {
  const hits = await search(user, query);
  if (hits.length !== 1) throw fail(`${what} ${hits.length ? 'gibt es in Google Drive mehrmals' : 'fehlt in Google Drive'}`, 409);
  return hits[0].id;
}

/** values: the placeholders of the blank letter → { id, link } */
async function make(values, name, user) {
  const folder = await only(user, `name = '${FOLDER}' and mimeType = '${DIR}'`, `Der Ordner „${FOLDER}“`);
  const [templateId, [drafts]] = await Promise.all([
    only(user, `'${folder}' in parents and name = '${BLANK}' and mimeType = '${DOC}'`, `Die Vorlage „${BLANK}“`),
    search(user, `'${folder}' in parents and name = '${DRAFTS}' and mimeType = '${DIR}'`)]);
  try {
    const { id, link } = JSON.parse(await gateway.callTool(user.email, 'google_docs_fillTemplate', { templateId, values, name, parentId: drafts?.id || folder, letter: true }));
    return { id, link };
  } catch (e) { throw fail(`Der Brief ließ sich nicht erstellen: ${e.message}`.slice(0, 300), 502); }
}

/** A Doc nobody needs any more; that it stays behind is no reason to fail. */
const drop = (id, user) => gateway.callTool(user.email, 'google_drive_trash_file', { fileId: id }).catch(() => {});

module.exports = { make, drop };
