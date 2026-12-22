'use strict';
/** Unit: the app runs IN this process so that c8 measures server.js, routes and lib. HTTP suites run in a separate process. */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, resetAuthEnv, tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, 'testschluessel-'.padEnd(48, 'x'));
const errorPage = require('../lib/error-page');

// stands for finance, contacts and dms
const ANSWERS = {
  '/api/external/units': { items: [{ unit_key: 'Musterstraße 3a|EG', label: 'Musterstraße 3a, EG' }] },
  '/api/external/contracts': { items: [{ number: 'V000001', title: 'Mietvertrag', partner_name: 'Erika Mustermann' }] },
  '/api/external/payments': { items: [{ id: 7, payee: 'Stadtwerke Beispiel', amount_cents: 12345, reference: 'RE-1' }] },
  '/api/external/contacts': { items: [{ number: 'C000001', name: 'Erika Mustermann' }, { number: 'C000002', name: 'Max Beispiel' }] },
  '/api/external/documents': { items: [{ number: 'D000001', title: 'Hausgeldabrechnung', sender_name: 'Beispiel' }] },
  '/api/external/documents/buildings': { items: [{ ref: 'b-0000000001', label: 'Musterstraße 3a' }] },
};
const asked = []; const urls = [];
const stub = http.createServer((req, res) => {
  asked.push(req.headers); urls.push(req.url);
  const [at, query] = req.url.split('?');
  let body = ANSWERS[at];
  // contacts searches itself, as the real app does
  const q = new URLSearchParams(query).get('q');
  if (q && at === '/api/external/contacts') body = { items: body.items.filter((c) => c.name.toLowerCase().includes(q.toLowerCase())) };
  res.writeHead(body ? 200 : 500, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body || { error: 'kaputt' }));
});

let t;
before(async () => {
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${stub.address().port}`;
  Object.assign(process.env, { BH_FINANCE_URL: url, BH_CONTACTS_URL: url, BH_DMS_URL: url });
  t = await startApp();
});
after(() => { stub.close(); return t.close(); });
beforeEach(() => resetAuthEnv({ TRUST_PROXY_AUTH: '1' }));

const admin = { as: 'erika@beispiel.de', role: 'admin' };
const json = async (url, opts) => (await t.call(url, { ...admin, ...opts })).json();

test('Bündel und Cache-Buster', async () => {
  for (const u of ['/api/build-id', '/bh-styles.css', '/app.css', '/app.js', '/build-version-check.js']) assert.equal((await t.call(u)).status, 200, u);
  assert.match(await (await t.call('/', admin)).text(), /app\.js\?v=[a-z0-9]+/);
});

test('Stammdaten: Arten, Phasen, Personen', async () => {
  const meta = await json('/api/case-types');
  assert.ok(meta.types.length >= 12);
  assert.equal(meta.phases.cancelled, 'Abgebrochen');
  assert.deepEqual(meta.people, [{ email: 'erika@beispiel.de', name: 'erika@beispiel.de' }]);
});

test('Verknüpfungsziele kommen mit genauer Kennung aus der jeweiligen App, für die Person', async () => {
  const find = (kind, q = '') => json(`/api/link-targets?kind=${kind}&q=${encodeURIComponent(q)}`);
  assert.equal((await find('unit')).items[0].ref, 'Musterstraße 3a|EG');
  assert.equal((await find('contract')).items[0].ref, 'V000001');
  assert.equal((await find('payment')).items[0].label, 'Stadtwerke Beispiel · 123,45 €');
  assert.deepEqual((await find('contact', 'max')).items.map((x) => x.ref), ['C000002']);
  assert.equal((await find('document', 'haus')).items[0].ref, 'D000001');
  assert.equal((await find('building')).items[0].ref, 'b-0000000001');
  assert.equal(asked.at(-1)['x-act-as-email'], 'erika@beispiel.de');
  assert.equal((await t.call('/api/link-targets?kind=mail', admin)).status, 400);
});

test('andere App nicht erreichbar → 502 mit Meldung', async () => {
  const keep = process.env.BH_FINANCE_URL;
  process.env.BH_FINANCE_URL = 'http://127.0.0.1:1';
  const res = await t.call('/api/link-targets?kind=unit', admin);
  process.env.BH_FINANCE_URL = keep;
  assert.equal(res.status, 502);
  assert.match((await res.json()).error, /nicht erreichbar/);
});

test('außen: dieselbe Logik, Verlauf nennt das Werkzeug, external_key verhindert Doppelanlage', async () => {
  const headers = { 'x-act-as-secret': fs.readFileSync(process.env.BH_ACT_AS_FILE, 'utf8'), 'x-act-as-email': 'erika@beispiel.de', 'x-act-as-role': 'admin' };
  const post = () => t.call('/api/external/cases', { method: 'POST', headers, body: { title: 'Von außen', type: 'other', assignee_kind: 'zottel', external_key: 'k-1' } });
  const first = await post(); const second = await post();
  assert.equal(first.status, 201);
  assert.equal(second.status, 200);
  const a = await first.json(); const b = await second.json();
  assert.equal(b.number, a.number);
  assert.equal(b.duplicate, true);
  assert.equal(a.events[0].via, 'api');
});

test('Einstellungen: neue Art, Status in Benutzung bleibt', async () => {
  const body = { label: 'Versicherung', statuses: ['open', 'in_progress', 'waiting', 'done'].map((p) => ({ key: p, label: p, phase: p })), fields: [{ key: 'policy', label: 'Police' }] };
  assert.equal((await t.call('/api/case-types/insurance', { method: 'PUT', ...admin, body })).status, 200);
  await json('/api/cases', { method: 'POST', body: { title: 'Police prüfen', type: 'insurance', assignee_kind: 'me' } });
  const res = await t.call('/api/case-types/insurance', { method: 'PUT', ...admin, body: { statuses: body.statuses.map((s) => ({ ...s, key: `x_${s.key}` })) } });
  assert.equal(res.status, 409);
  assert.equal((await json('/api/case-types/insurance', { method: 'PUT', body: { label: 'Versicherungen' } })).fields[0].key, 'policy');
});

test('Kaputtes JSON → 400, kein Stacktrace', async () => {
  const bad = await fetch(`${t.base}/api/cases`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-user-email': 'erika@beispiel.de', 'x-user-role': 'admin' }, body: '{kaputt' });
  assert.equal(bad.status, 400);
  assert.doesNotMatch(await bad.text(), /node_modules|at .*\.js/);
});

test('Fehlerbehandlung: 500 mit Vorgangsnummer ohne Interna; Fehlerseite escaped', () => {
  const sent = {};
  const res = { status(s) { sent.status = s; return this; }, json(b) { sent.body = b; return this; }, set() { return this; }, type() { return this; }, send(b) { sent.body = b; return this; } };
  const original = console.error;
  console.error = () => {};
  try { errorPage.errorHandler(new Error('geheimes Detail'), { originalUrl: '/api/x' }, res, () => {}); } finally { console.error = original; }
  assert.equal(sent.status, 500);
  assert.doesNotMatch(JSON.stringify(sent.body), /geheimes Detail/);
  errorPage.sendError({ originalUrl: '/x' }, res, { status: 403, message: '<script>x</script>' });
  assert.doesNotMatch(sent.body, /<script>x<\/script>/);
});

test('Suche: der Suchtext geht an die App, die Antwort nennt Treffer und Kappung', async () => {
  const keep = ANSWERS['/api/external/contacts'];
  ANSWERS['/api/external/contacts'] = { items: Array.from({ length: 80 }, (_, i) => ({ number: `C${String(i + 1).padStart(6, '0')}`, name: `Person ${i + 1}` })) };
  const all = await json('/api/link-targets?kind=contact');
  assert.equal(all.items.length, 50);
  assert.equal(all.total, 80);
  assert.equal((await json('/api/link-targets?kind=contact&q=Person%2077')).items[0].ref, 'C000077');
  assert.ok(urls.includes('/api/external/contacts?q=Person%2077'));
  ANSWERS['/api/external/contacts'] = keep;
  ANSWERS['/api/external/documents'].total = 120;
  assert.equal((await json('/api/link-targets?kind=document&q=haus')).total, 120);
});
