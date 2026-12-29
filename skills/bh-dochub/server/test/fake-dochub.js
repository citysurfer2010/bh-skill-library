'use strict';
/** A rebuilt DocHub on this machine, only as far as the skill uses it. Invented data. */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { HOME } = require('./fake.js');
const session = require('../lib/dochub/session.js');
const guard = require('../lib/dochub/guard.js');

const LOGIN = { email: 'erika@beispiel.de', password: 'erfundenes-kennwort' };
const dh = {};
const reset = () => Object.assign(dh, { log: [], password: LOGIN.password, expired: 0, fail: {}, hang: {}, docs: [], fields: [], roles: [], uploaded: false, count: 1, fileCookie: null, pdfRedirect: null, pdf: '%PDF-1.7 signed', page: {} });

/** Request of a document: null for a draft. */
const requestOf = (d) => (d.draft ? null : d.sr || `sr-${d.id}`);
const statusOf = (d) => d.status || (d.done ? 'FINALIZED' : 'IN_PROGRESS');
/** d.history: older or newer activities, newest first: [{ type, pdf }]. */
const historyOf = (d) => d.history || (d.done ? [{ type: 'SIGN_REQUEST_FINALIZE', pdf: `c-${d.id}` }] : [{ type: 'SIGN_REQUEST_CREATE' }]);

function activities(d) {
  const sr = requestOf(d);
  const included = [
    { id: d.id, type: 'documents', attributes: { title: d.title, 'created-at': new Date().toISOString() }, relationships: { ...(sr ? { 'sign-request': { data: { id: sr } } } : {}), 'owner-entity': { data: { id: 'E1' } } } },
    { id: 'E1', type: 'entities', attributes: { slug: 'erika' } },
    ...(sr ? [{ id: sr, type: 'sign-requests', attributes: { status: statusOf(d) } },
      ...(d.signers || [{ email: 'max@beispiel.de', status: d.done ? 'FINALIZED' : 'EMAIL_READ' }]).map((s, i) => ({ id: i ? `s${i}-${d.id}` : `s-${d.id}`, type: 'signers', attributes: s, relationships: { 'sign-request': { data: { id: sr } } } }))] : []),
  ];
  return historyOf(d).map((h, i) => ({ data: { id: `a-${d.id}-${i}`, type: 'document-activities', attributes: { 'activity-type': h.type, 'created-at': new Date(Date.now() - i * 60_000).toISOString(), parameters: h.pdf ? { compiled_pdf_id: h.pdf } : {} },
    relationships: { document: { data: { id: d.id } } } }, included }));
}

let other;
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://x');
    const route = `${req.method} ${u.pathname}`;
    let body = null; try { body = JSON.parse(raw); } catch { /* multipart or empty */ }
    dh.log.push({ route, body, cookie: req.headers.cookie || '', xsrf: req.headers['x-xsrf-token'] });
    const send = (data, status = 200, extra = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...extra }); res.end(JSON.stringify(data)); };
    if (dh.fail[route]) return send({ error: `${LOGIN.email} ${LOGIN.password}` }, dh.fail[route]);
    if (dh.hang[route]) return undefined; // never answers
    if (route === 'GET /sign-in') return send({}, 200, { 'set-cookie': ['XSRF-TOKEN=abc%3D; path=/', 'sess-v2=s1; path=/'] });
    if (route === 'POST /api/v1/users/sessions/sign-in') {
      return body.user.password === dh.password && req.headers['x-xsrf-token'] === 'abc=' ? send({ data: { id: 'u1', type: 'users', relationships: { entity: { data: { id: 'E1' } } } } }) : send({}, 401);
    }
    if (dh.expired > 0) { dh.expired -= 1; return send({}, 401); }
    if (route === 'GET /api/v1/document-activities') {
      const all = dh.docs.flatMap(activities);
      return send({ data: all.map((a) => a.data), included: all.flatMap((a) => a.included), meta: { 'total-pages': 1 } });
    }
    if (u.pathname.startsWith('/api/v1/features/')) return send({ data: { attributes: { limit: 3, count: dh.count, paywall: true } } });
    if (route.startsWith('GET /api/v1/pages/')) return send({ data: { id: 'p1', type: 'pages' }, included: dh.fields.map((f, i) => ({ id: `f${i}`, type: 'formfields', attributes: f.attributes || {}, relationships: f.relationships })) });
    if (route.startsWith('GET /api/v1/documents/')) {
      const id = u.pathname.split('/').at(-1);
      const known = dh.docs.find((d) => d.id === id);
      const sr = known && requestOf(known);
      return send({ data: { id, attributes: { title: known?.title || 'Neu', 'updated-at': dh.updatedAt || '2027-01-01T10:00:00Z' }, relationships: sr ? { 'sign-request': { data: { id: sr } } } : {} }, included: [
        { id: 'E1', type: 'entities', attributes: { slug: 'erika' } },
        { id: 'p1', type: 'pages', attributes: { 'document-page-num': 1, width: 595, height: 842, ...dh.page } },
        ...dh.roles.map((email, i) => ({ id: `r${i}`, type: 'document-roles', attributes: { email } })),
      ] });
    }
    if (route.startsWith('GET /api/v1/compiled-pdfs/')) return send({ data: { attributes: { 'url-file-name': 'fertig' } } });
    if (route.startsWith('GET /pdf/')) { res.writeHead(302, { location: dh.pdfRedirect || `http://localhost:${other.address().port}/file` }); return res.end(); }
    if (route === 'POST /api/v1/documents/source-with-upload-fingerprint') return dh.uploaded ? send({ data: { id: 'doc-new' } }) : send({}, 404);
    if (route === 'POST /api/v1/s3-direct') return send({ url: `${session.config.base}/s3`, fields: { key: 'up/${filename}' } });
    if (route === 'POST /s3') return send({}, 201);
    if (route === 'POST /api/v1/import-source-file-tasks') { dh.uploaded = true; return send({ data: {} }); }
    if (route === 'POST /api/v1/document-roles/create-with-emails') { dh.roles.push(...body.emails); return send({ data: [] }); }
    if (route === 'POST /api/v1/formfields/create-many') { dh.fields.push(...body.data); return send({ data: [] }); }
    return send({ data: {} });
  });
});

async function start() {
  other = http.createServer((req, res) => {
    if (req.url === '/back') { res.writeHead(302, { location: `${session.config.base}/pdf/back.pdf` }); return res.end(); }
    dh.fileCookie = req.headers.cookie || '';
    return res.end(dh.pdf);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await new Promise((r) => other.listen(0, r));
  Object.assign(session.config, { base: `http://127.0.0.1:${server.address().port}`, uploadHosts: /^127\.0\.0\.1$/, secure: false, pollMs: 1 });
}
const stop = () => { for (const s of [server, other]) { s.closeAllConnections(); s.close(); } };
const elsewhere = (route) => `http://localhost:${other.address().port}${route}`;
/** A signature field of role r<i> as DocHub returns it. */
const field = (i = 0, attributes = {}) => ({ attributes: { ff_type: 'dhSignature', mbox_offset_x: 60, mbox_offset_y: 100, width: 150, height: 28, ...attributes },
  relationships: { page: { data: { id: 'p1' } }, document_role: { data: { id: `r${i}` } } } });

/** A fresh start: no session, no lock, the owner signed in to the gateway. */
function fresh() {
  reset(); session.reset(); guard.forget();
  fs.rmSync(path.join(HOME, '.config'), { recursive: true, force: true });
  Object.assign(process.env, { BH_DOCHUB_USER: LOGIN.email, BH_DOCHUB_PASSWORD: LOGIN.password, BH_DOCHUB_OWNER: 'erika' });
}
const count = (route) => dh.log.filter((l) => l.route === route).length;

module.exports = { dh, start, stop, fresh, count, elsewhere, field, LOGIN };
