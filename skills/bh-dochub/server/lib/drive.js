'use strict';
/**
 * The Drive folder "DocHub". What was prepared is remembered on the file itself (appProperties), there is no database.
 */
const crypto = require('crypto');
const { google } = require('./io.js');

const FOLDER = 'application/vnd.google-apps.folder';
const API = 'https://www.googleapis.com/drive/v3/files';
const q = (query, fields) => google('GET', `${API}?q=${encodeURIComponent(query)}&fields=${encodeURIComponent(`files(${fields})`)}&orderBy=createdTime%20desc&pageSize=200`);

async function folder(create) {
  const found = (await q(`name = 'DocHub' and mimeType = '${FOLDER}' and 'root' in parents and trashed = false`, 'id')).files || [];
  if (found.length) return found.at(-1).id;
  if (!create) return null;
  return (await google('POST', `${API}?fields=id`, { name: 'DocHub', mimeType: FOLDER, parents: ['root'] })).id;
}

/** → the prepared files, newest first. */
async function prepared() {
  const id = await folder(false);
  if (!id) return [];
  const files = (await q(`'${id}' in parents and trashed = false`, 'id,name,createdTime,webViewLink,appProperties')).files || [];
  return files.filter((f) => f.appProperties?.bh_dochub === 'prepared');
}

/** Uploads a PDF once: the same content under the same name is reused, other content gets -2, -3 … */
async function upload(name, bytes, props) {
  const parent = await folder(true);
  const sha = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 24);
  const have = await prepared();
  let free = name;
  for (let i = 2; have.some((f) => f.name === free); i += 1) {
    const same = have.find((f) => f.name === free);
    const p = same.appProperties;
    if (p.src === props.src && (props.mod ? p.mod === props.mod : p.sha === sha)) {
      await mark(same.id, props);
      return { ...same, reused: true };
    }
    free = name.replace(/\.pdf$/, `-${i}.pdf`);
  }
  const boundary = `dochub${crypto.randomBytes(12).toString('hex')}`;
  const meta = JSON.stringify({ name: free, parents: [parent], appProperties: { bh_dochub: 'prepared', sha, ...props } });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`),
    bytes, Buffer.from(`\r\n--${boundary}--`),
  ]);
  return google('POST', 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink',
    body, { 'Content-Type': `multipart/related; boundary=${boundary}` });
}

const mark = (fileId, props) => google('PATCH', `${API}/${fileId}?fields=id`, { appProperties: props });

module.exports = { folder, prepared, upload, mark };
