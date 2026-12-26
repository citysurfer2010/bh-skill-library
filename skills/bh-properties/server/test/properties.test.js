'use strict';
/** Properties MCP: one tool per route of the app, small schemas, calls it with secret and user name, passes messages on. */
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
    res.writeHead(req.url.includes('U-0009') ? 409 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url.includes('U-0009') ? { error: 'Jemand hat den Eintrag inzwischen geändert' } : { number: 'U-0001' }));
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
const { TOOLS, TOOL_SCHEMAS } = require('../tools/index.js');
const app = path.join(__dirname, '..', '..', '..', '..', 'apps', 'properties');

test.before(() => new Promise((r) => stub.listen(0, '127.0.0.1', r)));
test.after(() => stub.close());

test('every route of the app has exactly one tool and the other way round', (t) => {
  const table = path.join(app, 'routes', 'table.js');
  if (!fs.existsSync(table)) return t.skip('apps/properties is not next to the skill');
  // read the table as text: loading it would need the app's dependencies and database
  const routes = [...fs.readFileSync(table, 'utf8').matchAll(/^\s*\['(\w+)', '([^']+)', '(\w+)'/gm)].map((m) => `${m[3]} ${m[1]} ${m[2]}`);
  const tools = Object.values(TOOLS).map((x) => `${x.name} ${x.route[0]} ${x.route[1]}`);
  assert.equal(routes.length, 67);
  return assert.deepEqual(tools.sort(), routes.sort());
});

test('each tool schema stays under 1500 characters; the object list matches the model', () => {
  for (const s of TOOL_SCHEMAS) assert.ok(JSON.stringify(s).length < 1500, `${s.name}: ${JSON.stringify(s).length}`);
  if (fs.existsSync(app)) assert.deepEqual([...TOOLS.list.inputSchema.properties.object.enum].sort(), Object.keys(require(path.join(app, 'lib', 'model')).OBJECTS).sort());
});

test('calls the app as the gateway user; object and number go into the path, fields into the body', async () => {
  const env = { BH_PROPERTIES_URL: `http://127.0.0.1:${stub.address().port}`, BH_ACT_AS_SECRET: 'x'.repeat(40), HOME: '/var/lib/mcp-gateway/users/erika' };
  await rpc(env, [call('list', { object: 'term', filter: { agreement: 'RA-0001' }, limit: 5 }), call('update', { object: 'unit', number: 'U-0001', version: 2, fields: { usage: 'vacant' } })]);
  const by = (m) => seen.find((s) => s.method === m);
  assert.equal(by('GET').url, '/api/external/records/term?agreement=RA-0001&limit=5');
  assert.equal(by('GET').user, 'erika');
  assert.equal(by('PATCH').url, '/api/external/records/unit/U-0001');
  assert.deepEqual(by('PATCH').body, { usage: 'vacant', version: 2 });
});

test('lists and dossiers: the list name and the object go into the path, view and search into the query', async () => {
  const env = { BH_PROPERTIES_URL: `http://127.0.0.1:${stub.address().port}`, BH_ACT_AS_SECRET: 'x'.repeat(40), HOME: '/var/lib/mcp-gateway/users/erika' };
  const from = seen.length;
  await rpc(env, [call('list_view', { list: 'statements', view: 'missing', year: 2025 }), call('get_dossier', { object: 'bank_account', number: 'BA-0001' }), call('deposit_reverse', { number: 'KB-0001', note: 'x' })]);
  assert.deepEqual(seen.slice(from).map((s) => s.url).sort(), ['/api/external/dossiers/bank_account/BA-0001', '/api/external/lists/statements?view=missing&year=2025', '/api/external/movements/KB-0001/reverse']);
});

test('messages of the app and a missing setup are said plainly', async () => {
  const env = { BH_PROPERTIES_URL: `http://127.0.0.1:${stub.address().port}`, BH_ACT_AS_SECRET: 'x'.repeat(40) };
  const [conflict, missing] = await rpc(env, [call('unit', { number: 'U-0009' }), call('unit', {})]);
  assert.match(conflict.result.content[0].text, /inzwischen geändert/);
  assert.equal(conflict.result.isError, true);
  assert.match(missing.result.content[0].text, /number fehlt/);
  const [off] = await rpc({ BH_PROPERTIES_URL: '', BH_ACT_AS_SECRET: '' }, [call('portfolio', {})]);
  assert.match(off.result.content[0].text, /nicht eingerichtet/);
});

test('writes carry the version and the confirmations the app asks for', () => {
  const has = (name, keys) => { for (const k of keys) assert.ok(TOOLS[name].inputSchema.properties[k], `${name}.${k}`); };
  has('archive', ['version']); has('restore', ['version']);
  assert.ok(TOOLS.archive.inputSchema.required.includes('version') && TOOLS.restore.inputSchema.required.includes('version'));
  has('statement_save', ['version', 'correct', 'heating_method', 'heating_override_co2_deducted']);
  has('statement_release', ['confirm_scheduled_prepayments', 'confirm_co2_checked', 'confirm_missing_costs', 'missing_costs_reason']);
  has('statement_save', ['heating_source']); has('preview', ['heating_source']); has('weg_change', ['preview']);
  has('statement_delivery', ['version', 'sent_on', 'received_on']); has('statement_dispatch', ['version']);
  // „In der Bank geändert“ is for a person at the browser only
  assert.ok(!Object.values(TOOLS).some((x) => x.route[1].includes('/confirm')));
  has('statement_cancel', ['version', 'reason']); has('preview', ['statement']);
  for (const name of ['statement_item', 'statement_item_add', 'statement_item_remove']) assert.ok(TOOLS[name].inputSchema.required.includes('version'), name);
  assert.deepEqual(TOOLS.statement_cancel.inputSchema.required, ['number', 'version', 'reason']);
  has('preview', ['correct', 'heating_method', 'heating_override_co2_deducted']);
});

test('an input a tool does not know is refused, not dropped', async () => {
  const before = seen.length;
  const [out] = await rpc({ BH_PROPERTIES_URL: `http://127.0.0.1:${stub.address().port}`, BH_ACT_AS_SECRET: 'x'.repeat(40) }, [call('portfolio', { children: {} })]);
  assert.match(out.result.content[0].text, /Unbekannte Angabe: children/);
  assert.equal(seen.length, before);
});
