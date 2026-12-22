'use strict';
/** BH Versand MCP: one tool per route of the app, none that sends. Against a small fake server, nothing real. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { TOOLS } = require('../tools.js');

const seen = [];
const stub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    seen.push({ method: req.method, url: req.url, user: req.headers['x-act-as-user'], body: body && JSON.parse(body) });
    res.writeHead(req.url.includes('VS-0009') ? 409 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url.includes('VS-0009') ? { error: 'Nach dem ersten Versand bleiben Inhalt, Empfänger und Dokumente unverändert' } : { number: 'VS-0001', items: [] }));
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

test('there is no tool that sends, checks, confirms or cancels', async () => {
  assert.deepEqual(Object.keys(TOOLS).sort(), ['balance', 'create', 'discard', 'get', 'letter', 'letterUpdate', 'list', 'update']);
  for (const x of Object.values(TOOLS)) assert.doesNotMatch(x.route[1], /send|review|confirm|release|cancel|preview|check/, x.name);
  const [res] = await rpc({}, [call('send', { number: 'VS-0001' })]);
  assert.match(res.error.message, /Unbekanntes Tool/);
  for (const x of Object.values(TOOLS)) assert.ok(!('reviewed' in x.inputSchema.properties), x.name);
});

test('every route of the app has exactly one tool and the other way round', (t) => {
  const table = path.join(__dirname, '..', '..', '..', '..', 'apps', 'dispatch', 'routes', 'table.js');
  if (!fs.existsSync(table)) return t.skip('apps/dispatch is not next to the skill');
  const routes = [...fs.readFileSync(table, 'utf8').matchAll(/^\s*\['(\w+)', '([^']+)', '(\w+)'/gm)].map((m) => `${m[3]} ${m[1]} ${m[2]}`);
  const tools = Object.values(TOOLS).map((x) => `${x.name} ${x.route[0]} ${x.route[1]}`);
  assert.equal(routes.length, 8);
  return assert.deepEqual(tools.sort(), routes.sort());
});

test('calls the app as the gateway user and says the app’s messages plainly', async () => {
  const env = { BH_DISPATCH_URL: `http://127.0.0.1:${stub.address().port}`, BH_ACT_AS_SECRET: 'x'.repeat(40), HOME: '/var/lib/mcp-gateway/users/erika' };
  const [, , locked] = await rpc(env, [call('list', { view: 'due' }), call('create', { title: 'Brief', email_on: true, post_on: false }), call('update', { number: 'VS-0009', version: 2, subject: 'x' })]);
  assert.equal(seen.find((s) => s.method === 'GET').url, '/api/external/shipments?view=due');
  assert.equal(seen.find((s) => s.method === 'GET').user, 'erika');
  assert.deepEqual(seen.find((s) => s.method === 'POST').body, { title: 'Brief', email_on: true, post_on: false });
  assert.equal(locked.result.isError, true);
  assert.match(locked.result.content[0].text, /unverändert/);
  const [off] = await rpc({ BH_DISPATCH_URL: '', BH_ACT_AS_SECRET: '' }, [call('list', {})]);
  assert.match(off.result.content[0].text, /nicht eingerichtet/);
});

test('every schema fits into what Zottel passes on (1500 characters), required names first', () => {
  for (const x of Object.values(TOOLS)) {
    const json = JSON.stringify(x.inputSchema);
    assert.ok(json.length <= 1500, `${x.name}: ${json.length}`);
    assert.deepEqual(Object.keys(x.inputSchema.properties).slice(0, x.inputSchema.required.length).sort(), [...x.inputSchema.required].sort(), x.name);
  }
});
