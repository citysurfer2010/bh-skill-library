'use strict';
/**
 * BH Vorgänge, DMS and BH Kontakte for the notice tests: one local server with the routes the app asks, holding the cases in memory,
 * plus a stand-in for Gmail. Invented data only; nothing is ever sent. `fake.fail` = a path part that answers with an error.
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const gateway = require('../lib/gateway');

const fake = { cases: [], documents: [], drafts: [], fail: '', email: 'erika@beispiel.de' };
const detail = (c) => ({ ...c, tasks: { open: c.tasks.filter((t) => !t.done_at), done: c.tasks.filter((t) => t.done_at) } });
const add = (body) => {
  const number = `V${String(fake.cases.length + 1).padStart(6, '0')}`;
  const c = { number, version: 1, phase: 'open', status: 'received', created_at: '2026-12-10T10:00:00Z', tasks: [], comments: [], fields: {}, links: [], ...body };
  fake.cases.push(c);
  return c;
};

function cases(method, url, body) {
  const [, number, part] = /^\/cases(?:\/(V\d+))?(?:\/(.+))?$/.exec(url.pathname) || [];
  if (!number && method === 'GET') {
    const q = url.searchParams;
    return { items: fake.cases.filter((c) => c.type === q.get('type') && c.links.some((l) => l.kind === 'unit' && l.ref === q.get('unit')) && q.get('phase').split(',').includes(c.phase)) };
  }
  if (!number) {
    const known = body.external_key && fake.cases.find((c) => c.external_key === body.external_key);
    return known ? { ...detail(known), duplicate: true } : detail(add(body));
  }
  const c = fake.cases.find((x) => x.number === number);
  if (method === 'PATCH') { Object.assign(c, { ...body, fields: { ...c.fields, ...body.fields }, version: c.version + 1 }); }
  if (part === 'links' && !c.links.some((l) => l.kind === body.kind && l.ref === body.ref)) c.links.push(body);
  if (part === 'comments') c.comments.push(body.text);
  if (part === 'tasks') c.tasks.push({ id: c.tasks.length + 1, ...body });
  if (part === 'tasks/skip') Object.assign(c.tasks.find((t) => t.id === body.action), { done_at: 'now', reason: body.reason });
  return detail(c);
}

function answer(method, url, body) {
  if (url.pathname.startsWith('/cases')) return cases(method, url, body);
  if (url.pathname === '/documents') {
    const q = url.searchParams.get('q'); const link = url.searchParams.get('link');
    return { items: fake.documents.filter((d) => (!q || d.number === q) && (!link || d.link === link)) };
  }
  return { number: 'C000001', name: 'Erika Mustermann', salutation: 'Frau', last_name: 'Mustermann', email: fake.email };
}

async function start() {
  const secret = path.join(process.env.DATA_DIR, 'act-as');
  fs.writeFileSync(secret, 'geheim-'.padEnd(48, 'x'));
  process.env.BH_ACT_AS_FILE = secret;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const url = new URL(req.url.replace('/api/external', ''), 'http://x');
      const down = fake.fail && `${req.method} ${url.pathname} ${raw}`.includes(fake.fail);
      res.writeHead(down ? 500 : 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(down ? { error: 'gerade gestört' } : answer(req.method, url, raw ? JSON.parse(raw) : {})));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, { BH_CASES_URL: base, BH_DMS_URL: base, BH_CONTACTS_URL: base });
  gateway.setRpc(async (_email, _method, { name, arguments: args }) => {
    if (name !== 'google_gmail_createDraft') return { isError: true, content: [{ text: 'nicht erlaubt' }] };
    fake.drafts.push(args);
    return { content: [{ text: `Entwurf erstellt. ID: r${fake.drafts.length}` }] };
  });
  return () => { gateway.setRpc(null); server.close(); };
}

module.exports = { fake, add, start };
