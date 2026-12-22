'use strict';
const gapi = require('../../lib/gapi.js');
const { letterHtml } = require('../../lib/letter-html.js');
const upload = require('../drive/upload-file.js');

const https = require('https');
const { getAccessToken } = require('../../lib/auth.js');
/** The Doc as PDF bytes. */
async function pdfOf(id) {
  const token = await getAccessToken();
  return new Promise((resolve, reject) => {
    https.request({ hostname: 'www.googleapis.com', path: `/drive/v3/files/${id}/export?mimeType=application/pdf`, headers: { Authorization: `Bearer ${token}` } }, (res) => {
      const parts = []; res.on('data', (c) => parts.push(c)); res.on('end', () => (res.statusCode === 200 ? resolve(Buffer.concat(parts)) : reject(new Error(String(res.statusCode)))));
    }).on('error', reject).end();
  });
}
const MM = (mm) => ({ magnitude: Math.round(mm * 72 / 25.4 * 10) / 10, unit: 'PT' });
// The window as LetterXpress wants it for registered mail: sender 45 to 50 mm, code 50 to 67 mm (empty), address 67 to 90 mm (22.12.2026).
const SENDER_TOP_MM = 45.4; const ADDRESS_TOP_MM = 68; const SENDER_HEIGHT_MM = 3.3;
const LINES = { oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] };

module.exports = {
  name: 'docs.createLetter',
  description: 'Creates a letter as a Google Doc in the German business letter layout (DIN 5008): sender line, recipient address, place and date (TT.MM.JJJJ, default today), bold subject, salutation, text, closing, name, enclosures. Use it for every letter such as a cancellation, an objection or a request to an authority. Optionally also a PDF in the same folder.',
  inputSchema: { type: 'object', required: ['sender', 'recipient', 'subject', 'body'], properties: {
    title: { type: 'string', description: 'File name; default subject' },
    parentId: { type: 'string', description: 'Drive folder ID' },
    sender: { ...LINES, description: 'Name and address of the sender, one line each' },
    recipient: { ...LINES, description: 'Company or person and address, one line each' },
    contact: { type: 'object', description: 'Contact person shown right of the address with phone and e-mail (DIN 5008 info block)', properties: { name: { type: 'string' }, phone: { type: 'string' }, email: { type: 'string' } } },
    place: { type: 'string', description: 'City for the date line, e.g. Berlin' },
    date: { type: 'string', description: 'TT.MM.JJJJ, default today' },
    subject: { type: 'string' },
    reference: { ...LINES, description: 'Customer or contract numbers below the subject' },
    salutation: { type: 'string' },
    body: { type: 'string', description: 'Paragraphs separated by a blank line; lines starting with "- " become a list' },
    closing: { type: 'string' },
    signature: { ...LINES, description: 'Name under the closing; for someone signing on behalf, add e.g. "i. V. für …"' },
    enclosures: LINES,
    pdf: { type: 'boolean', description: 'Also save a PDF next to the Doc' },
  } },
  handler: async (args) => {
    const { html, problem } = letterHtml(args);
    if (problem) return gapi.err(problem);
    const name = String(args.title || args.subject).slice(0, 120);
    const made = await upload.handler({ content: html, fileName: name, parentId: args.parentId || 'root', mimeType: 'text/html', convertTo: 'document', format: 'json' });
    if (made.isError) return made;
    const doc = JSON.parse(made.content[0].text);
    await gapi.gapiJSON('POST', `https://docs.googleapis.com/v1/documents/${doc.id}:batchUpdate`, { requests: [{ updateDocumentStyle: { documentStyle: { marginTop: MM(20), marginBottom: MM(20), marginLeft: MM(25), marginRight: MM(20), pageSize: { width: MM(210), height: MM(297) } }, fields: 'marginTop,marginBottom,marginLeft,marginRight,pageSize' } },
      { updateParagraphStyle: { range: { startIndex: 1, endIndex: 2 }, paragraphStyle: { spaceAbove: MM(SENDER_TOP_MM - 20), spaceBelow: MM(ADDRESS_TOP_MM - SENDER_TOP_MM - SENDER_HEIGHT_MM) }, fields: 'spaceAbove,spaceBelow' } }] });
    let pdf = null;
    if (args.pdf) {
      const bytes = await pdfOf(doc.id).catch(() => null);
      const saved = bytes && await upload.handler({ content: bytes.toString('base64'), contentEncoding: 'base64', fileName: `${name}.pdf`, parentId: args.parentId || 'root', mimeType: 'application/pdf', format: 'json' });
      pdf = saved && !saved.isError ? JSON.parse(saved.content[0].text) : null;
    }
    return gapi.ok(`Brief erstellt: ${name}\nID: ${doc.id}\nLink: ${doc.webViewLink}${pdf ? `\nPDF: ${pdf.webViewLink} (ID ${pdf.id})` : args.pdf ? '\nPDF: ließ sich nicht anlegen' : ''}`);
  },
};
