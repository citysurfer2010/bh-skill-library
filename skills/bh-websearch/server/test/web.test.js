'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const t = require('../lib/tavily.js');
const search = require('../tools/web/search.js');
const page = require('../tools/web/fetch.js');

process.env.BH_TAVILY_API_KEY = 'test';
const reply = (status, body) => { const seen = []; t.setFetch(async (url, o) => { seen.push([url, JSON.parse(o.body)]); return { ok: status === 200, status, json: async () => body }; }); return seen; };

test('search: limits, filters and readable hits', async () => {
  const seen = reply(200, { results: [{ title: 'Titel', url: 'https://a.example/x', content: 'Text\n mit  Lücken' }] });
  const r = await search.handler({ query: ' Zug  Berlin ', maxResults: 99, news: true, site: 'a.example', days: 7 });
  assert.equal(r.content[0].text, '1. Titel\nhttps://a.example/x\nText mit Lücken');
  assert.equal(seen[0][1].query, 'Zug Berlin'); assert.equal(seen[0][1].max_results, 10); assert.equal(seen[0][1].topic, 'news');
  assert.match(seen[0][1].start_date, /^\d{4}-\d\d-\d\d$/); assert.deepEqual(seen[0][1].include_domains, ['a.example']);
});
test('errors name the reason without the key', async () => {
  reply(432, {}); await assert.rejects(search.handler({ query: 'x' }), /Monatsguthaben/);
  reply(500, {}); await assert.rejects(search.handler({ query: 'x' }), /Status 500/);
  assert.equal((await search.handler({ query: ' ' })).isError, true);
});
test('only public pages', async () => {
  for (const u of ['http://localhost/x', 'http://127.0.0.1/', 'http://[::1]/', 'https://a.example:8080/', 'https://u:p@a.example/', 'file:///etc/passwd', 'http://nas.local/', 'http://mcp-gateway/', 'x']) assert.throws(() => t.publicUrl(u), undefined, u);
  assert.equal(t.publicUrl('https://a.example/pfad?x=1'), 'https://a.example/pfad?x=1');
});
test('long pages come in parts', async () => {
  reply(200, { results: [{ raw_content: 'a'.repeat(13_000) }] });
  assert.match((await page.handler({ url: 'https://a.example' })).content[0].text, /offset 12000/);
  reply(200, { results: [], failed_results: [{}] }); assert.equal((await page.handler({ url: 'https://a.example' })).isError, true);
});
test('without a key there are no tools', () => {
  const r = spawnSync('node', [path.join(__dirname, '..', 'server.js')], { input: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n', env: { PATH: process.env.PATH }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(r.stdout).result.tools, []);
});
