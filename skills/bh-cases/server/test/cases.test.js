'use strict';
/** Cases MCP: one tool per route of the app, calls it with secret and user name, passes the app's messages on. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

const seen = [];
const stub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, user: req.headers['x-act-as-user'], body: body && JSON.parse(body) });
    res.writeHead(req.url.includes('V000009') ? 409 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url.includes('V000009') ? { error: 'Jemand hat den Vorgang inzwischen geändert' } : { number: 'V000001', items: [], total: 0 }));
  });
});

function rpc(env, msgs) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, ...env } });
    let out = '';
    const timer = setTimeout(() => child.kill(), 10_000);
    child.stdout.on('data', (c) => { out += c; if (out.split('\n').length > msgs.length) child.kill(); });
    child.on('close', () => { clearTimeout(timer); resolve(out.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).sort((a, b) => a.id - b.id)); });
    msgs.forEach(([method, params], i) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: i + 1, method, params })}\n`));
  });
}
const call = (name, args) => ['tools/call', { name, arguments: args }];

test.before(() => new Promise((r) => stub.listen(0, '127.0.0.1', r)));
test.after(() => stub.close());

test('every route of the app has exactly one tool and the other way round', (t) => {
  const table = path.join(__dirname, '..', '..', '..', '..', 'apps', 'cases', 'routes', 'table.js');
  if (!fs.existsSync(table)) return t.skip('apps/cases is not next to the skill');
  // read the table as text: loading it would need the app's dependencies and database
  const routes = [...fs.readFileSync(table, 'utf8').matchAll(/^\s*\['(\w+)', '([^']+)', '(\w+)'/gm)].map((m) => `${m[3]} ${m[1]} ${m[2]}`);
  const tools = Object.values(require('../tools/index.js').TOOLS).map((x) => `${x.name} ${x.route[0]} ${x.route[1]}`);
  assert.ok(routes.length >= 29);
  return assert.deepEqual(tools.sort(), routes.sort());
});

test('calls the app as the gateway user; number goes into the path, the rest into query or body', async () => {
  const env = { BH_CASES_URL: `http://127.0.0.1:${stub.address().port}`, BH_ACT_AS_SECRET: 'x'.repeat(40), HOME: '/var/lib/mcp-gateway/users/erika' };
  await rpc(env, [call('list', { who: 'me', due: 'overdue' }), call('update', { number: 'V000001', version: 2, status: 'done' }), call('unlink', { number: 'V000001', kind: 'url', ref: 'https://beispiel.de/a' })]);
  const by = (m) => seen.find((s) => s.method === m);
  assert.equal(by('GET').url, '/api/external/cases?limit=30&who=me&due=overdue');
  assert.equal(by('GET').user, 'erika');
  assert.deepEqual(by('PATCH').body, { version: 2, status: 'done' });
  assert.equal(by('PATCH').url, '/api/external/cases/V000001');
  assert.match(by('DELETE').url, /links\?kind=url&ref=https/);
});

test('messages of the app and a missing setup are said plainly', async () => {
  const env = { BH_CASES_URL: `http://127.0.0.1:${stub.address().port}`, BH_ACT_AS_SECRET: 'x'.repeat(40) };
  const [conflict, noNumber] = await rpc(env, [call('get', { number: 'V000009' }), call('get', {})]);
  assert.match(conflict.result.content[0].text, /inzwischen geändert/);
  assert.equal(conflict.result.isError, true);
  assert.match(noNumber.result.content[0].text, /number fehlt/);
  const [off] = await rpc({ BH_CASES_URL: '', BH_ACT_AS_SECRET: '' }, [call('list', {})]);
  assert.match(off.result.content[0].text, /nicht eingerichtet/);
});

test('every schema fits into what Zottel passes on (1500 characters), required names first', () => {
  for (const x of Object.values(require('../tools/index.js').TOOLS)) {
    const json = JSON.stringify(x.inputSchema);
    assert.ok(json.length <= 1500, `${x.name}: ${json.length}`);
    const names = Object.keys(x.inputSchema.properties);
    assert.deepEqual(names.slice(0, x.inputSchema.required.length).sort(), [...x.inputSchema.required].sort(), x.name);
  }
});

test('list answers in short form with a small limit and says how much is left out', async () => {
  const { list } = require('../tools/index.js').TOOLS;
  const item = (i) => ({ number: `V${String(i).padStart(6, '0')}`, title: `Vorgang ${i}`, type_label: 'Allgemein', icon: 'folder', status: 'open', status_label: 'Offen', phase: 'open', assignee: 'Erika', units: [], version: 1, due_on: '2026-12-31' });
  const keep = global.fetch;
  let url = '';
  global.fetch = async (u) => { url = u; return { ok: true, json: async () => ({ total: 84, items: Array.from({ length: 30 }, (_, i) => item(i)) }) }; };
  Object.assign(process.env, { BH_CASES_URL: 'http://cases', BH_ACT_AS_SECRET: 'x'.repeat(40) });
  const out = JSON.parse((await list.handler({})).content[0].text);
  global.fetch = keep;
  assert.match(url, /limit=30/);
  assert.equal(out.shown, '30 von 84');
  assert.deepEqual(Object.keys(out.items[0]).sort(), ['assignee', 'due_on', 'number', 'status', 'title', 'type', 'version']);
  assert.ok(JSON.stringify(out).length < 8000);
});

test('human confirmations have no tool and every path part comes from an argument', async () => {
  const all = Object.values(require('../tools/index.js').TOOLS);
  assert.ok(!all.some((x) => /confirm|paid|booking$|qr|cancel/i.test(x.route[1]) || (x.route[0] !== 'get' && /bookings?/.test(x.route[1]))), 'no tool confirms, marks paid or assigns a booking');
  for (const x of all) {
    const parts = [...x.route[1].matchAll(/:(\w+)/g)].length;
    assert.ok(x.inputSchema.required.length >= parts, x.name);
  }
  const env = { BH_CASES_URL: `http://127.0.0.1:${stub.address().port}`, BH_ACT_AS_SECRET: 'x'.repeat(40), HOME: '/var/lib/mcp-gateway/users/erika' };
  seen.length = 0;
  await rpc(env, [call('changeCost', { number: 'V000001', id: 3, amount_cents: 5 }), call('changeSubtype', { type: 'damage', subtype: 'maler', hidden: true })]);
  assert.deepEqual(seen.map((s) => [s.url, s.body]).sort(), [['/api/external/case-types/damage/subtypes/maler', { hidden: true }], ['/api/external/cases/V000001/costs/3', { amount_cents: 5 }]]);
});
