'use strict';
/** gmail.messagePdf, gmail.setLabels and gmail.search with pages (21.12.2026), Google faked. */
const test = require('node:test');
const assert = require('node:assert/strict');
const gapi = require('../lib/gapi.js');
const drive = require('../lib/drive-bytes.js');
const upload = require('../tools/drive/upload-file.js');
const { cleanHtml } = require('../lib/mail-html.js');

const calls = []; let answer = () => ({ status: 404, data: {} });
gapi.gapiJSON = async (method, url, body) => { calls.push([method, url, body]); return answer(method, url, body); };
gapi.gapi = async (method, url) => { calls.push([method, url]); return { status: 204, body: '' }; };
const docs = []; let exportFails = 0;
upload.handler = async (a) => { docs.push(a); return { content: [{ type: 'text', text: JSON.stringify({ id: `doc${docs.length}` }) }] }; };
drive.driveFile = async (id) => { if (exportFails) { exportFails--; throw new Error('Drive antwortet 403'); } return { content: Buffer.from(`%PDF of ${id}`) }; };

const pdfTool = require('../tools/gmail/message-pdf.js');
const labels = require('../tools/gmail/set-labels.js');
const search = require('../tools/gmail/search.js');
const b64 = (s) => Buffer.from(s).toString('base64url');
const json = (r) => { assert.ok(!r.isError, r.content[0].text); return JSON.parse(r.content[0].text); };

test('HTML of a mail is written anew: no scripts, forms, handlers or remote pictures, links only http(s)', () => {
  const out = cleanHtml('<html><head><style>p{}</style><title>T</title></head><body onload="x()"><script>alert("<p>")</script><form action="https://boese.beispiel.de"><input value="x"><select><option>a</option></select></form>'
    + '<p style="color:red" onclick="y()">Hallo &amp; <a href="javascript:alert(1)">weg</a> <a href="https://beispiel.de/?a=1&amp;b=\'2\'">da</a></p><img src="https://zaehl.beispiel.de/p.gif" width="1"><img src="//x.de/p"><iframe src="https://x.de">i</iframe><!-- <script> -->'
    + '<table background="https://x.de/b.png"><tr><td colspan="2">Zelle</table><svg><image href="https://x.de"/></svg><unbekannt>bleibt</unbekannt> 1 < 2 <p title="a>b">Ende');
  assert.doesNotMatch(out.html, /script|style|onload|onclick|form|input|option|javascript|iframe|svg|zaehl|x\.de|boese|<img/i);
  assert.match(out.html, /<a href="https:\/\/beispiel\.de\/\?a=1&amp;b='2'">da<\/a>/); assert.match(out.html, /<a>weg<\/a>/);
  assert.match(out.html, /<td colspan="2">Zelle<\/td><\/tr><\/table>/); assert.match(out.html, /bleibt 1 &lt; 2 <p>Ende<\/p>$/);
  assert.equal(out.skippedImages, 2); assert.equal(out.truncated, false);
  assert.equal(cleanHtml('<p>a<img src="x" alt="<b>').html, '<p>a</p>', 'an unfinished tag is dropped');
});

test('huge mails are cut and say so, a flood of unfinished tags stays fast', () => {
  const big = cleanHtml(`<p>${'x'.repeat(500_000)}</p>`);
  assert.equal(big.truncated, true); assert.ok(big.html.length < 301_000); assert.match(big.html, /<\/p>$/);
  const t = Date.now(); cleanHtml('<a x="'.repeat(100_000)); cleanHtml('<script '.repeat(100_000)); assert.ok(Date.now() - t < 2000);
});

const message = (parts) => ({ id: 'm1abc', internalDate: '1797000000000', payload: { mimeType: 'multipart/mixed', headers: [{ name: 'From', value: 'Erika Mustermann <erika@beispiel.de>' }, { name: 'To', value: 'max@beispiel.de' }, { name: 'Cc', value: 'cc@beispiel.de' }, { name: 'Date', value: 'Mon, 21 Dec 2026 10:05:00 +0100' }, { name: 'Subject', value: 'ETV: Musterstraße 3a' }], parts } });
const alternative = { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/plain', body: { data: b64('nur Text') } }, { mimeType: 'multipart/related', parts: [{ mimeType: 'text/html', headers: [{ name: 'Content-Type', value: 'text/html; charset="iso-8859-1"' }], body: { data: Buffer.from('<p>Grüße <img src="cid:logo1" width="900" height="90"></p>', 'latin1').toString('base64url') } }, { mimeType: 'image/png', filename: 'logo.png', headers: [{ name: 'Content-ID', value: '<logo1>' }], body: { attachmentId: 'A1', size: 4 } }] }] };
const files = [alternative, { mimeType: 'application/pdf', filename: 'Einladung.pdf', body: { attachmentId: 'A2', size: 20_000 } }];
const gmail = (method, url) => (url.includes('/attachments/A1') ? { status: 200, data: { data: b64('PNG!') } } : url.includes('/messages/m1abc?format=full') ? { status: 200, data: message(files) } : { status: 200, data: {} });

test('messagePdf: head, attachment list, HTML with embedded picture; only the own temporary Doc is deleted', async () => {
  answer = gmail; calls.length = 0; docs.length = 0;
  const out = json(await pdfTool.handler({ messageId: 'm1abc' }));
  assert.deepEqual([out.filename, out.mimeType, Buffer.from(out.base64, 'base64').toString(), out.size], ['ETV Musterstraße 3a.pdf', 'application/pdf', '%PDF of doc1', 12]);
  const html = docs[0].content;
  for (const re of [/Von:<\/b> Erika Mustermann &lt;erika@beispiel\.de&gt;/, /An:<\/b> max@/, /Cc:<\/b> cc@/, /Datum:<\/b> 21\.12\.2026, 10:05/, /Betreff:<\/b> ETV: Musterstraße 3a/, /Einladung\.pdf \(20 KB\)/, /Grüße <img src="data:image\/png;base64,UE5HIQ==" width="600">/]) assert.match(html, re);
  assert.doesNotMatch(html, /nur Text|gekürzt/); assert.equal(docs[0].convertTo, 'document');
  assert.deepEqual(calls.filter(([m]) => m === 'DELETE').map(([, u]) => u), ['https://www.googleapis.com/drive/v3/files/doc1']);
});

test('messagePdf: export fails -> Doc deleted, one more try without pictures; a failure for good deletes too', async () => {
  answer = gmail; calls.length = 0; docs.length = 0; exportFails = 1;
  json(await pdfTool.handler({ messageId: 'm1abc' }));
  assert.equal(docs.length, 2); assert.doesNotMatch(docs[1].content, /<img/); assert.match(docs[1].content, /Bild\(er\)/);
  assert.equal(calls.filter(([m]) => m === 'DELETE').length, 2);
  calls.length = 0; exportFails = 2; await assert.rejects(pdfTool.handler({ messageId: 'm1abc' }), /403/);
  assert.equal(calls.filter(([m]) => m === 'DELETE').length, 2);
});

test('messagePdf: a plain text mail without attachments, broken ids refused', async () => {
  answer = () => ({ status: 200, data: { payload: { mimeType: 'text/plain', headers: [], body: { data: b64('Zeile <eins>\nzwei\n\nAbsatz') } } } }); docs.length = 0;
  assert.equal(json(await pdfTool.handler({ messageId: 'plain1' })).filename, 'E-Mail.pdf');
  assert.match(docs[0].content, /Zeile &lt;eins&gt;<br>zwei<\/p><p[^>]*>Absatz/);
  assert.equal((await pdfTool.handler({ messageId: '../x' })).isError, true);
});

const gmailLabels = (initial, race) => {
  const list = [{ id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'UNREAD', name: 'UNREAD', type: 'system' }, ...initial];
  return (method, url, body) => {
    if (url.endsWith('/labels') && method === 'GET') return { status: 200, data: { labels: list } };
    if (url.endsWith('/labels')) { list.push({ id: `L${list.length}`, name: body.name, type: 'user' }); return race ? { status: 409, data: {} } : { status: 200, data: list.at(-1) }; }
    return { status: 200, data: {} };
  };
};

test('setLabels: makes missing labels with their parent, ignores case and unknown ones to remove', async () => {
  answer = gmailLabels([{ id: 'L1', name: 'dms/ablegen', type: 'user' }]); calls.length = 0;
  assert.deepEqual(json(await labels.handler({ messageId: 'm1abc', add: ['DMS/Abgelegt'], remove: ['DMS/Ablegen', 'Gibt es nicht'] })), { added: ['DMS/Abgelegt'], removed: ['DMS/Ablegen'] });
  assert.deepEqual(calls.filter(([m, u]) => m === 'POST' && u.endsWith('/labels')).map((c) => c[2].name), ['DMS', 'DMS/Abgelegt']);
  assert.deepEqual(calls.at(-1)[2], { addLabelIds: ['L4'], removeLabelIds: ['L1'] });
});

test('setLabels: without a message only ensures; 409 counts as existing; Gmail labels are refused', async () => {
  answer = gmailLabels([], true); calls.length = 0;
  assert.deepEqual(json(await labels.handler({ messageId: '', add: ['DMS/Zu prüfen'] })), { added: [], removed: [] });
  assert.ok(!calls.some(([, u]) => u.endsWith('/modify')));
  for (const a of [{ remove: ['inbox'] }, { remove: ['UNREAD'] }]) assert.equal((await labels.handler({ messageId: 'm1abc', ...a })).isError, true);
  assert.ok(!calls.some(([, u]) => u.endsWith('/modify')));
  answer = () => ({ status: 403, data: { error: { message: 'insufficient scopes' } } });
  assert.match((await labels.handler({ messageId: 'm1abc', add: ['DMS'] })).content[0].text, /403: insufficient/);
});

test('search: pageToken goes in, the next one comes in the last line', async () => {
  answer = (m, url) => (url.includes('/messages?') ? { status: 200, data: { messages: [{ id: 'a' }], nextPageToken: url.includes('pageToken=t2') ? undefined : 't2' } } : { status: 200, data: { payload: { headers: [] } } });
  assert.match((await search.handler({ query: 'label:x' })).content[0].text, /\nNächste Seite: t2$/);
  calls.length = 0;
  assert.doesNotMatch((await search.handler({ query: 'label:x', pageToken: 't2' })).content[0].text, /Nächste Seite|weitere/);
  assert.match(calls[0][1], /&pageToken=t2$/);
});
