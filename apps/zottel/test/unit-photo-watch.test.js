'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'zottel-'));
process.env.BH_ICLOUD_PHOTOS_OWNER = 'Anna@Beispiel.de';
process.env.BH_PUBLIC_URL = 'https://plattform.example/';
process.env.BH_GATEWAY_TOKEN_FILE = path.join(process.env.DATA_DIR, 'token');
fs.writeFileSync(process.env.BH_GATEWAY_TOKEN_FILE, 'test-token\n');
const { getDb } = require('../lib/db');
const gateway = require('../lib/gateway');
const watch = require('../lib/photo-watch');

const OWNER = 'anna@beispiel.de';
let status = {}; let calls = []; let broken = false;
gateway.setRpc(async (email, method, params) => {
  calls.push([email, method, params.name]);
  if (broken) throw new Error('Gateway weg');
  return { content: [{ type: 'text', text: JSON.stringify(status) }] };
});

const messages = () => getDb().prepare("SELECT m.content, c.title, c.unread, c.user_email FROM messages m JOIN chats c ON c.id = m.chat_id ORDER BY m.id").all();
const at = (day, hour = 10) => new Date(`2027-01-${String(day).padStart(2, '0')}T${String(hour - 1).padStart(2, '0')}:00:00Z`); // Berlin is UTC+1 in January
const ago = (day, hours) => new Date(at(day).getTime() - hours * 3600_000).toISOString();

test('only between 9 and 20 o\'clock Berlin, and only with an owner', async () => {
  status = { loginNeeded: true };
  assert.equal(await watch.tick(at(1, 8)), null);
  assert.equal(await watch.tick(at(1, 20)), null);
  process.env.BH_ICLOUD_PHOTOS_OWNER = '';
  assert.equal(await watch.tick(at(1)), null);
  process.env.BH_ICLOUD_PHOTOS_OWNER = 'Anna@Beispiel.de';
  assert.equal(calls.length, 0);
});

test('fine: no message, asked once a day as the app account', async () => {
  status = { loginNeeded: false, lastUploadAt: ago(2, 47) };
  assert.equal(await watch.tick(at(2, 9)), null);
  assert.equal(await watch.tick(at(2, 19)), null);
  assert.deepEqual(calls, [[null, 'tools/call', 'icloudphotos_status']]);
  assert.equal(messages().length, 0);
});

test('login needed: one message with cause and link, one reminder after three days, then silence', async () => {
  status = { loginNeeded: true, lastUploadAt: ago(3, 1) };
  assert.equal(await watch.tick(at(3)), 'message');
  const [first] = messages();
  assert.equal(first.user_email, OWNER);
  assert.equal(first.title, 'Foto-Abgleich');
  assert.equal(first.unread, 1);
  assert.match(first.content, /neue Anmeldung/);
  assert.match(first.content, /\(https:\/\/plattform\.example\/profile\/icloud-photos\/\)/);
  assert.match(first.content, /Letzter Upload: 03\.01\.2027/);
  assert.equal(await watch.tick(at(4)), null);
  assert.equal(await watch.tick(at(5)), null);
  assert.equal(await watch.tick(at(6, 9)), 'reminder');
  assert.match(messages()[1].content, /^Erinnerung: /);
  assert.equal(await watch.tick(at(9)), null);
  assert.equal(await watch.tick(at(20)), null);
  assert.equal(messages().length, 2);
});

test('recovery resets: the next outage is reported again', async () => {
  status = { loginNeeded: false, lastUploadAt: ago(21, 1) };
  assert.equal(await watch.tick(at(21)), null);
  status = { loginNeeded: false, open: 0, lastUploadAt: ago(22, 49) };
  assert.equal(await watch.tick(at(22)), 'message');
  assert.match(messages()[2].content, /kein neues iCloud-Foto/);
});

test('files waiting on the server name the Synology as the next step; no upload yet is no outage', async () => {
  status = { loginNeeded: false, lastUploadAt: null };
  assert.equal(await watch.tick(at(23)), null);
  status = { loginNeeded: false, open: 4, lastUploadAt: ago(24, 72) };
  assert.equal(await watch.tick(at(24)), 'message');
  assert.match(messages()[3].content, /Synology läuft/);
});

test('a failed look is repeated an hour later, not every minute', async () => {
  broken = true; calls = [];
  await assert.rejects(watch.tick(at(25, 9)), /Gateway weg/);
  assert.equal(await watch.tick(new Date(at(25, 9).getTime() + 60_000)), null);
  broken = false; status = { loginNeeded: false, lastUploadAt: ago(25, 1) };
  assert.equal(await watch.tick(at(25, 10)), null);
  assert.equal(calls.length, 2);
});

const repo = path.join(__dirname, '..', '..', '..');
const alone = !fs.existsSync(path.join(repo, 'platform')) && 'only in the repository (the app is rolled out alone)';
test('the gateway grants the photo tool to the app account; the settings reach the apps', { skip: alone }, () => {
  const read = (f) => fs.readFileSync(path.join(repo, f), 'utf8');
  assert.ok(JSON.parse(read('services/bh-mcp-gateway/servers.json')).find((s) => s.id === 'icloudphotos').users.includes('bh-apps'));
  for (const k of ['BH_PUBLIC_URL', 'BH_ICLOUD_PHOTOS_OWNER']) {
    assert.ok(read('platform/apps/setup-apps.sh').includes(`-e "${k}=`), k);
    assert.ok(read('platform/apps/supervisor.mjs').includes(`"${k}"`), k);
  }
});

test('without a person the call runs as the app account: token only, no act-as headers', async () => {
  const real = global.fetch; let sent;
  global.fetch = async (_url, options) => { sent = options.headers; return { status: 200, json: async () => ({ result: { content: [{ type: 'text', text: '{}' }] } }) }; };
  try {
    gateway.setRpc(null);
    await gateway.callTool(null, 'icloudphotos_status', {});
    assert.deepEqual(Object.keys(sent).sort(), ['authorization', 'content-type']);
  } finally { global.fetch = real; }
});
