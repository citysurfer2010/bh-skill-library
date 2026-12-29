'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { TOOLS } = require('../tools.js');

test('speaks MCP and offers no tool that signs or deletes', () => {
  const input = [['tools/list', {}], ['tools/call', { name: 'sign', arguments: {} }]].map(([method, params], i) => JSON.stringify({ jsonrpc: '2.0', id: i + 1, method, params })).join('\n');
  const out = spawnSync(process.execPath, [path.join(__dirname, '..', 'server.js')], { input: `${input}\n`, encoding: 'utf8', timeout: 10_000 });
  const res = out.stdout.trim().split('\n').map((l) => JSON.parse(l)).sort((a, b) => a.id - b.id);
  assert.deepEqual(res[0].result.tools.map((t) => t.name), ['list', 'status', 'prepare', 'collect', 'send', 'remind', 'void']);
  assert.match(res[1].error.message, /Unbekanntes Tool/);
});

test('every schema fits into what Zottel passes on (1500 characters), required names first', () => {
  for (const x of Object.values(TOOLS)) {
    const json = JSON.stringify(x.inputSchema);
    assert.ok(json.length <= 1500, `${x.name}: ${json.length}`);
    assert.deepEqual(Object.keys(x.inputSchema.properties).slice(0, x.inputSchema.required.length).sort(), [...x.inputSchema.required].sort(), x.name);
  }
  for (const n of ['send', 'remind', 'void']) assert.match(TOOLS[n].description, /nur nach ausdrücklichem Ja/);
});

test('the gateway passes the account only to this server, for one person; no credential stands in a file', () => {
  const root = path.join(__dirname, '..', '..', '..', '..');
  const servers = path.join(root, 'services', 'bh-mcp-gateway', 'servers.json');
  if (!fs.existsSync(servers)) return;
  const all = JSON.parse(fs.readFileSync(servers, 'utf8'));
  const withAccount = all.filter((s) => (s.envFrom || []).some((k) => k.startsWith('BH_DOCHUB_')));
  assert.deepEqual(withAccount.map((s) => [s.id, s.users.length]), [['dochub', 1]]);
});

test('the Google client of bh-google-workspace provides what is used', () => {
  const lib = '../../../bh-google-workspace/server/lib';
  assert.equal(typeof require(`${lib}/gapi.js`).gapiJSON, 'function');
  assert.equal(typeof require(`${lib}/drive-bytes.js`).driveFile, 'function');
  assert.equal(typeof require(`${lib}/gmail-helpers.js`).listAttachments, 'function');
});
