'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sync-'));
process.env.HOME = dir; process.env.BH_ICLOUD_SYNC_DB = path.join(dir, 's.db'); process.env.BH_ICLOUD_INBOX = path.join(dir, 'in');
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');
const dsm = require('../../../bh-nas/server/lib/dsm.js');
const sync = require('../lib/photo-sync.js');
const json = (o) => ({ type: 'application/json', body: Buffer.from(JSON.stringify(o)), truncated: false });
const put = (rel, mtime = 1000) => { const f = path.join(process.env.BH_ICLOUD_INBOX, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); fs.utimesSync(f, mtime, mtime); return f; };
function setup(reply) {
  sync.close(); fs.rmSync(process.env.BH_ICLOUD_SYNC_DB, { force: true }); fs.rmSync(process.env.BH_ICLOUD_INBOX, { recursive: true, force: true }); fs.mkdirSync(process.env.BH_ICLOUD_INBOX);
  const seen = [];
  dsm.setTransport(async () => json({ success: true, data: { sid: 'S' } }));
  dsm.setUploadTransport(async (q, f, file) => { seen.push({ q, f, name: file.name, path: file.path, size: file.size }); return reply(seen); });
  return seen;
}

test('Upload: fester Zielordner, nie ueberschreiben, halbe Dateien bleiben', async () => {
  const seen = setup(() => ({ success: true }));
  put('2026/2026-11/IMG_1.HEIC'); put('2026/2026-11/IMG_2.HEIC.part'); put('anderswo/x.jpg');
  assert.deepEqual(await sync.step(), { uploaded: true });
  assert.deepEqual(await sync.step(), { done: true, removedLocal: 0 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].f.path, '/photo/iCloud-Matti/2026/2026-11'); assert.equal(seen[0].f.overwrite, 'false'); assert.equal(seen[0].name, 'IMG_1.HEIC');
});

test('Upload: Vorhandenes zaehlt als erledigt, andere Fehler bleiben offen', async () => {
  setup(() => ({ success: false, error: { code: 1805 } }));
  put('2026/2026-11/a.jpg');
  assert.deepEqual(await sync.step(), { existed: true });
  setup(() => ({ success: false, error: { code: 408 } }));
  put('2026/2026-11/b.jpg');
  await assert.rejects(sync.step(), /408/);
  assert.equal(sync.counts().open, 1);
});

test('Aufraeumen: nur Hochgeladenes jenseits der neuesten 700', async () => {
  setup(() => ({ success: true }));
  const oldest = put('2020/2020-01/alt.jpg', 500);
  for (let i = 0; i < 700; i++) put(`2026/2026-11/n${i}.jpg`, 2000 + i);
  for (let i = 0; i < 701; i++) await sync.step();
  const end = await sync.step();
  assert.equal(end.removedLocal, 1); assert.equal(fs.existsSync(oldest), false);
  const keep = put('2019/2019-01/offen.jpg', 400);
  await assert.deepEqual(sync.counts().open, 1); assert.equal(fs.existsSync(keep), true);
});

test('Videos: Datei wird von der Platte gestreamt, Obergrenze in Bytes raeumt Hochgeladenes', async () => {
  const seen = setup(() => ({ success: true }));
  process.env.BH_ICLOUD_KEEP_BYTES = '3';
  try {
    const old = put('2025/2025-01/alt.MOV', 100); put('2026/2026-01/a.MOV', 300); put('2026/2026-02/b.MOV', 400);
    for (let i = 0; i < 3; i++) await sync.step();
    const b = seen.find((x) => x.name === 'b.MOV');
    assert.equal(seen.length, 3); assert.equal(b.path.endsWith('b.MOV'), true); assert.equal(b.size, 1);
    const end = await sync.step();
    assert.equal(end.removedLocal, 0); assert.equal(fs.existsSync(old), true);
    process.env.BH_ICLOUD_KEEP_BYTES = '2';
    assert.equal((await sync.step()).removedLocal, 1); assert.equal(fs.existsSync(old), false);
  } finally { delete process.env.BH_ICLOUD_KEEP_BYTES; }
});

test('Status: Anmeldung noetig nur mit Merker, juengster Upload aus der Tabelle', async () => {
  setup(() => ({ success: true }));
  assert.deepEqual(sync.health(), { loginNeeded: false, lastUploadAt: null });
  put('2026/2026-11/a.jpg'); fs.writeFileSync(path.join(process.env.BH_ICLOUD_INBOX, '.login-needed'), '');
  const before = Date.now();
  await sync.step();
  const status = JSON.parse((await require('../tools/photo-sync/status.js').handler({})).content[0].text);
  assert.equal(status.loginNeeded, true); assert.equal(status.local, 1); assert.equal(status.uploaded, 1);
  assert.ok(Date.parse(status.lastUploadAt) >= before);
});
