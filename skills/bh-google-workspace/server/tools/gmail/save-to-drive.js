'use strict';
/**
 * gmail.saveToDrive (15.12.2026): files a mail attachment into a Drive folder in one step, without the bytes
 * passing through the assistant. check: true only looks (attachment, folder path, same name already there)
 * and writes nothing, so the app can show a confirmation card first.
 */
const { apiErr, err, gapiJSON, ok, okJson } = require('../../lib/gapi.js');
const { listAttachments } = require('../../lib/gmail-helpers.js');

const USERS = 'https://gmail.googleapis.com/gmail/v1/users/me';
const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const MAX_BYTES = 25_000_000;
const FOLDER = 'application/vnd.google-apps.folder';

const norm = (s) => String(s || '').normalize('NFC').toLowerCase();
// Drive names may hold almost anything, but a slash or line break in a file name only causes trouble later.
const cleanName = (s) => String(s || '').normalize('NFC').replace(/[\r\n\t/\\]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
const withExtension = (name, original) => { const ext = (String(original).match(/\.[a-z0-9]{2,5}$/i) || [''])[0]; return ext && !name.toLowerCase().endsWith(ext.toLowerCase()) ? `${name}${ext}` : name; };

async function folderPath(id, depth = 6) {
  const names = []; let next = id; let first = null;
  for (let i = 0; i < depth && next; i++) {
    const r = await gapiJSON('GET', `${DRIVE}/${encodeURIComponent(next)}?fields=id,name,mimeType,parents,webViewLink&supportsAllDrives=true`);
    if (r.status !== 200) { if (i === 0) return { error: r }; break; }
    if (i === 0) first = r.data;
    names.unshift(r.data.name); next = r.data.parents?.[0];
  }
  return { folder: first, path: names.join(' / ') };
}

module.exports = {
  name: 'gmail.saveToDrive',
  description: 'Saves an attachment of a mail into a Google Drive folder (binary-safe, the file is not passed through the chat). filename picks the attachment (part of the name is enough, needed when there are several). check: true only checks attachment, target folder and name clashes and saves nothing.',
  inputSchema: { type: 'object', properties: {
    messageId: { type: 'string', description: 'Message id from gmail.search, gmail.thread or gmail.get' },
    filename: { type: 'string', description: 'Which attachment (part of its name)' },
    folderId: { type: 'string', description: 'Drive id of the target folder' },
    fileName: { type: 'string', description: 'Name in Drive; the extension of the attachment is added if missing. Default: name of the attachment' },
    check: { type: 'boolean', description: 'Only check, save nothing' },
    format: { type: 'string', enum: ['text', 'json'] },
  }, required: ['messageId', 'folderId'] },
  handler: async ({ messageId, filename, folderId, fileName, check, format }) => {
    if (!messageId || !folderId) return err('messageId und folderId sind Pflicht.');
    const m = await gapiJSON('GET', `${USERS}/messages/${encodeURIComponent(messageId)}?format=full`);
    if (m.status !== 200) return apiErr('gmail.saveToDrive', m.status, m.data);
    const all = listAttachments(m.data.payload);
    if (!all.length) return err('Diese Mail hat keine Anhänge.');
    const hits = all.filter((a) => norm(a.filename).includes(norm(filename)));
    if (!hits.length) return err(`Kein Anhang mit diesem Namen. Vorhanden: ${all.map((a) => a.filename).join(', ')}`);
    if (hits.length > 1) return err(`Mehrere Anhänge passen, bitte filename genauer angeben: ${hits.map((a) => a.filename).join(', ')}`);
    const att = hits[0];
    if (att.size > MAX_BYTES) return err(`Der Anhang ist zu groß (${Math.round(att.size / 1e6)} MB, höchstens 25 MB).`);
    const where = await folderPath(folderId);
    if (where.error) return apiErr('gmail.saveToDrive', where.error.status, where.error.data);
    if (where.folder.mimeType !== FOLDER) return err('folderId ist kein Ordner.');
    const name = withExtension(cleanName(fileName) || att.filename, att.filename);
    const q = `'${String(folderId).replace(/'/g, "\\'")}' in parents and name = '${name.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}' and trashed = false`;
    const same = await gapiJSON('GET', `${DRIVE}?q=${encodeURIComponent(q)}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true`);
    const exists = same.status === 200 && (same.data.files || []).length > 0;
    const headers = Object.fromEntries((m.data.payload?.headers || []).map((h) => [h.name.toLowerCase(), h.value]));
    const info = { attachment: att.filename, size: att.size, mimeType: att.mimeType, subject: headers.subject || '', from: headers.from || '', folderId, folder: where.path, folderLink: where.folder.webViewLink || null, fileName: name, exists };
    if (check) return format === 'json' ? okJson(info) : ok(`Prüfung, nichts gespeichert:\nAnhang: ${att.filename}\nZiel: ${where.path}\nName: ${name}${exists ? '\nAchtung: Im Ordner gibt es schon eine Datei mit diesem Namen.' : ''}`);
    const a = await gapiJSON('GET', `${USERS}/messages/${encodeURIComponent(messageId)}/attachments/${att.attachmentId}`);
    if (a.status !== 200 || !a.data?.data) return apiErr('gmail.saveToDrive', a.status, a.data);
    const upload = require('../drive/upload-file.js');
    const r = await upload.handler({ content: Buffer.from(a.data.data, 'base64url').toString('base64'), contentEncoding: 'base64', fileName: name, parentId: folderId, mimeType: att.mimeType || undefined, format: 'json' });
    if (r.isError) return r;
    const saved = JSON.parse(r.content[0].text);
    if (format === 'json') return okJson({ ...info, id: saved.id, link: saved.webViewLink || null });
    return ok(`Gespeichert: ${saved.name}\nOrdner: ${where.path}\nID: ${saved.id}${saved.webViewLink ? `\nLink: ${saved.webViewLink}` : ''}`);
  },
};
