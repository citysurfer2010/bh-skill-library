'use strict';
/**
 * gmail.messagePdf (21.12.2026): the mail itself as a PDF, for filing it. There is no browser on the server, so the cleaned HTML
 * becomes a temporary Google Doc in the person's Drive (as docs.createLetter does), is exported and deleted again. Only exactly the
 * Doc made here is deleted, also when the export fails.
 */
const gapi = require('../../lib/gapi.js');
const drive = require('../../lib/drive-bytes.js');
const { mailDocument } = require('../../lib/mail-document.js');
const upload = require('../drive/upload-file.js');

const USERS = 'https://gmail.googleapis.com/gmail/v1/users/me';
const MM = (mm) => ({ magnitude: Math.round(mm * 72 / 25.4 * 10) / 10, unit: 'PT' });
const A4 = { pageSize: { width: MM(210), height: MM(297) }, marginTop: MM(15), marginBottom: MM(15), marginLeft: MM(18), marginRight: MM(15) };

async function pdfOfHtml(html, name) {
  const made = await upload.handler({ content: html, fileName: `Temporär ${name}`, parentId: 'root', mimeType: 'text/html', convertTo: 'document', format: 'json' });
  if (made.isError) throw new Error(made.content[0].text);
  const { id } = JSON.parse(made.content[0].text);
  try {
    await gapi.gapiJSON('POST', `https://docs.googleapis.com/v1/documents/${id}:batchUpdate`, { requests: [{ updateDocumentStyle: { documentStyle: A4, fields: Object.keys(A4).join(',') } }] }).catch(() => null); // the page format is not worth a failure
    return (await drive.driveFile(id)).content;
  } finally {
    const remove = () => gapi.gapi('DELETE', `https://www.googleapis.com/drive/v3/files/${id}`).catch((e) => ({ status: e.message }));
    const ok = (r) => r.status === 204 || r.status === 200;
    let gone = await remove();
    if (!ok(gone)) gone = await remove(); // once more
    if (!ok(gone)) process.stderr.write(`[bh-google-workspace] temporary mail document ${id} not deleted: ${gone.status}\n`);
  }
}

module.exports = {
  name: 'gmail.messagePdf',
  description: 'The mail itself (head, text, list of attachments) as a PDF, returned as JSON { filename, mimeType, size, base64 }. For apps that file a whole mail. Pictures from the net are not loaded. Nothing is kept in Drive.',
  inputSchema: { type: 'object', properties: { messageId: { type: 'string' } }, required: ['messageId'] },
  handler: async ({ messageId }) => {
    if (!/^[\w-]{4,64}$/.test(String(messageId || ''))) return gapi.err('messageId fehlt oder ist ungültig.');
    const m = await gapi.gapiJSON('GET', `${USERS}/messages/${messageId}?format=full`);
    if (m.status !== 200) return gapi.apiErr('gmail.messagePdf', m.status, m.data);
    const bytesOf = async (part) => {
      if (part.body?.data) return Buffer.from(part.body.data, 'base64url');
      if (!part.body?.attachmentId) return Buffer.alloc(0);
      const r = await gapi.gapiJSON('GET', `${USERS}/messages/${messageId}/attachments/${part.body.attachmentId}`);
      if (r.status !== 200 || !r.data?.data) throw new Error(`Teil der Mail nicht lesbar (${r.status})`);
      return Buffer.from(r.data.data, 'base64url');
    };
    let doc = await mailDocument(m.data, bytesOf);
    let pdf;
    try { pdf = await pdfOfHtml(doc.html, doc.filename); } catch (e) {
      if (!doc.html.includes('<img ')) throw e;
      doc = await mailDocument(m.data, bytesOf, { images: false }); // pictures can push the export over Google's limit
      pdf = await pdfOfHtml(doc.html, doc.filename);
    }
    return gapi.okJson({ filename: doc.filename, mimeType: 'application/pdf', size: pdf.length, base64: pdf.toString('base64') });
  },
};
