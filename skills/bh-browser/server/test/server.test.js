'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const client = require('../lib/client');
const { SCHEMAS, BY_NAME } = require('../tools');

test('all tools exist under the names the gateway turns into browser_*', () => {
  assert.deepEqual(SCHEMAS.map((t) => t.name).sort(), ['click', 'close', 'download', 'fill', 'job_cancel', 'job_list', 'job_start', 'job_status', 'login', 'open', 'read', 'screenshot', 'submit', 'upload']);
  for (const t of SCHEMAS) { assert.ok(t.description.length > 20); assert.equal(t.inputSchema.type, 'object'); }
  for (const n of ['submit', 'upload', 'screenshot', 'login', 'download']) assert.match(BY_NAME[n].description, /^INTERNAL/, n);
  assert.ok(!SCHEMAS.find((t) => t.name === 'job_start').inputSchema.properties.steps.items.properties.op.enum.includes('submit'), 'submit is no job step');
});

test('the user is the home folder of the process and goes to the worker with the key', async () => {
  process.env.HOME = '/var/lib/mcp-gateway/users/Anna'; process.env.BH_BROWSER_URL = 'http://bh-browser:3810'; process.env.BH_BROWSER_TOKEN = 'k';
  assert.equal(client.userName(), 'anna'); assert.equal(client.hasKey(), true);
  const seen = []; client.setTransport(async (route, body) => { seen.push([route, body]); return route === '/open' && body.url === 'x' ? { status: 400, json: { error: 'Das ist keine gültige Adresse.' } } : { status: 200, json: { title: 'T' } }; });
  assert.equal(await BY_NAME.read.handler({}).then((r) => r.content[0].text), '{"title":"T"}');
  await assert.rejects(() => BY_NAME.open.handler({ url: 'x' }), /keine gültige Adresse/);
  await BY_NAME.job_start.handler({ steps: [{ op: 'read' }], webhookUrl: 'http://zottel:3000/h' });
  assert.deepEqual(seen.at(-1), ['/job/start', { steps: [{ op: 'read' }], webhookUrl: 'http://zottel:3000/h' }]);
});

test('over stdio: without key no tools, with key all of them, errors come back as isError', async () => {
  // stdin stays open until every answer is in, as the gateway keeps it open.
  const run = (env, lines) => new Promise((resolve) => {
    const p = spawn('node', [path.join(__dirname, '../server.js')], { env: { PATH: process.env.PATH, ...env }, stdio: ['pipe', 'pipe', 'ignore'] });
    let out = ''; p.stdout.on('data', (d) => { out += d; if (out.trim().split('\n').length >= lines.length) p.stdin.end(); });
    p.on('close', () => resolve(out.trim().split('\n').map((l) => JSON.parse(l))));
    p.stdin.write(lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  });
  const list = { jsonrpc: '2.0', id: 2, method: 'tools/list' };
  const none = await run({ HOME: '/x/anna' }, [list]); assert.deepEqual(none[0].result.tools, []);
  const all = await run({ HOME: '/x/anna', BH_BROWSER_URL: 'http://127.0.0.1:1', BH_BROWSER_TOKEN: 'k' }, [list, { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read', arguments: {} } }, { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nix', arguments: {} } }]);
  const by = (id) => all.find((m) => m.id === id);
  assert.equal(by(2).result.tools.length, 14);
  assert.equal(by(3).result.isError, true); assert.match(by(3).result.content[0].text, /^Fehler:/);
  assert.equal(by(4).error.code, -32601);
});

test('login passes the approval switch and the question for a pending sign-in through', async () => {
  const seen = []; client.setTransport(async (route, body) => { seen.push([route, body]); return { status: 200, json: { state: 'awaiting_approval' } }; });
  await BY_NAME.login.handler({ sealed: 'x', await_approval: true });
  await BY_NAME.login.handler({ pending: 'p' });
  assert.deepEqual(seen, [['/login', { sealed: 'x', await_approval: true }], ['/login', { pending: 'p' }]]);
  const { properties, required } = SCHEMAS.find((t) => t.name === 'login').inputSchema;
  assert.deepEqual(Object.keys(properties), ['sealed', 'await_approval', 'pending']); assert.equal(required, undefined);
});
