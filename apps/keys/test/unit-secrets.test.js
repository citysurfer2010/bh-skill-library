'use strict';
/** Secrets: encrypted at rest, in no list, log or error message; wrong or missing key; input checks; flats from finance. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
process.env.DATA_DIR = require('./helpers').tmpDir(); // own database, also in the coverage run
const { startApp, entry } = require('./helpers');
const { getDb, DB_PATH } = require('../lib/db');
const vault = require('../lib/vault');

const me = { as: 'geheim@beispiel.de' };
const FLAT = { unit_key: 'unit-1', label: 'Musterstraße 3a, WE 1' };
let t; let finance; let made; const printed = [];
const originals = {};

before(async () => {
  for (const k of ['log', 'warn', 'error', 'info']) { originals[k] = console[k]; console[k] = (...a) => printed.push(a.join(' ')); }
  finance = http.createServer((req, res) => {
    const ok = req.url === '/api/external/units' && req.headers['x-act-as-email'] === me.as;
    res.writeHead(ok ? 200 : 403, { 'content-type': 'application/json' });
    res.end(JSON.stringify(ok ? { items: [FLAT] } : { error: 'Kein Zugang' }));
  });
  await new Promise((r) => finance.listen(0, '127.0.0.1', r));
  process.env.BH_FINANCE_URL = `http://127.0.0.1:${finance.address().port}`;
  t = await startApp();
  made = await (await t.call('/api/portals', { method: 'POST', ...me, body: entry({ units: [FLAT.unit_key], provider: 'Verwalter GmbH', valid_from: '2025-01-01', valid_to: '2026-06-30' }) })).json();
});
after(async () => { await t.close(); finance.close(); Object.assign(console, originals); });

const secrets = [entry().username, entry().password, entry().note];
const clean = (text, where) => secrets.forEach((s) => assert.ok(!text.includes(s), `Geheimnis in ${where}`));
const bytes = () => [DB_PATH, `${DB_PATH}-wal`].filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f).toString('latin1')).join('');
const reveal = (field, who = me, copy = false) => t.call(`/api/portals/${made.id}/reveal`, { method: 'POST', ...who, body: { field, copy } });

test('angelegt: Automatik aus, Wohnung mit Bezeichnung der Finanzen, keine Geheimnisse in der Antwort', () => {
  assert.equal(made.auto, false);
  assert.deepEqual(made.units, [FLAT]);
  for (const s of [entry().password, entry().note]) assert.ok(!JSON.stringify(made).includes(s));
});

test('Datenbank enthält Benutzername, Passwort und Notiz nur verschlüsselt, IV je Feld neu', async () => {
  clean(bytes(), 'Datenbank-Datei');
  const db = getDb();
  for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) clean(JSON.stringify(db.prepare(`SELECT * FROM "${name}"`).all()), `Tabelle ${name}`);
  const row = db.prepare('SELECT * FROM portals WHERE id = ?').get(made.id);
  for (const field of ['username', 'password', 'note']) assert.equal(vault.decrypt(row, field, row[`secret_${field}`]), entry()[field]);
  const again = await (await t.call('/api/portals', { method: 'POST', ...me, body: entry() })).json();
  const get = getDb().prepare('SELECT secret_password FROM portals WHERE id = ?');
  assert.notEqual(get.get(made.id).secret_password, get.get(again.id).secret_password);
  await t.call(`/api/portals/${again.id}`, { method: 'DELETE', ...me });
});

test('Listen, Einzelansicht, Protokoll und App-Schnittstelle: kein Passwort, keine Notiz', async () => {
  assert.equal((await reveal('password')).status, 200);
  assert.equal((await reveal('note', me, true)).status, 200);
  for (const url of ['/api/portals', '/api/log', '/api/status']) clean(await (await t.call(url, me)).text(), url);
  const one = await (await t.call(`/api/portals/${made.id}`, me)).text(); // the owner's form gets the user name, nothing else
  assert.equal(JSON.parse(one).username, entry().username);
  assert.ok(!one.includes(entry().password) && !one.includes(entry().note));
  const log = (await (await t.call('/api/log', me)).json()).items;
  assert.deepEqual([log[0].action, log[1].action, log[0].result], ['copy_note', 'show_password', 'ok']);
});

test('Anzeigen nur per POST, nie zwischengespeichert', async () => {
  assert.equal((await t.call(`/api/portals/${made.id}/reveal`, me)).status, 404);
  const res = await reveal('password');
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('Eingabefehler nennen das Feld, nie den Wert', async () => {
  const bad = [
    { url: 'http://portal.beispiel.de' }, { url: `https://erika:${entry().password}@portal.beispiel.de` }, { url: entry().password },
    { password: entry().password.repeat(40) }, { note: entry().note.repeat(500) }, { name: '' }, { username: 5 }, { password: '' },
    { valid_from: '2026-02-30' }, { valid_from: '2026-02-01', valid_to: '2026-01-01' }, { units: ['gibt-es-nicht'] }, { units: 'x' },
  ];
  for (const over of bad) {
    const res = await t.call('/api/portals', { method: 'POST', ...me, body: entry(over) });
    assert.equal(res.status, 400, Object.keys(over)[0]);
    clean(await res.text(), 'Fehlermeldung');
  }
});

test('falscher Schlüssel: nichts wird angezeigt, verständliche Meldung, Ablehnung protokolliert', async () => {
  const right = process.env.BH_KEYS_KEY;
  process.env.BH_KEYS_KEY = '33'.repeat(32);
  try {
    const res = await reveal('password');
    assert.equal(res.status, 409);
    const text = await res.text();
    assert.match(text, /anderen Schlüssel/);
    clean(text, 'Fehlermeldung');
    assert.equal((await t.call('/api/portals', me)).status, 200);
  } finally { process.env.BH_KEYS_KEY = right; }
  assert.equal((await (await t.call('/api/log', me)).json()).items[0].code, 'key_mismatch');
});

test('falscher Schlüssel: Ändern nur, wenn Passwort und Notiz ersetzt werden', async () => {
  const p = await (await t.call('/api/portals', { method: 'POST', ...me, body: entry() })).json();
  const right = process.env.BH_KEYS_KEY;
  process.env.BH_KEYS_KEY = '33'.repeat(32);
  try {
    const put = (over) => t.call(`/api/portals/${p.id}`, { method: 'PUT', ...me, body: entry(over) });
    for (const over of [{ password: '', note: undefined }, { password: '' }, { note: undefined }]) {
      const res = await put(over);
      assert.equal(res.status, 409);
      assert.equal((await res.json()).code, 'key_mismatch');
    }
    assert.equal((await put({})).status, 200);
    assert.equal((await (await t.call(`/api/portals/${p.id}/reveal`, { method: 'POST', ...me, body: { field: 'password' } })).json()).value, entry().password);
  } finally { process.env.BH_KEYS_KEY = right; }
  await t.call(`/api/portals/${p.id}`, { method: 'DELETE', ...me });
});

test('Daten sind an Eintrag, Besitzer und Feld gebunden', () => {
  const stored = vault.encrypt({ id: 1, owner: 'a@beispiel.de' }, 'password', 'x-geheim');
  assert.equal(vault.decrypt({ id: 1, owner: 'a@beispiel.de' }, 'password', stored), 'x-geheim');
  for (const [e, f] of [[{ id: 2, owner: 'a@beispiel.de' }, 'password'], [{ id: 1, owner: 'b@beispiel.de' }, 'password'], [{ id: 1, owner: 'a@beispiel.de' }, 'note']]) {
    assert.throws(() => vault.decrypt(e, f, stored), { code: 'decrypt_failed' });
  }
});

test('ohne Schlüssel startet die App, speichert und zeigt nichts und sagt es', async () => {
  const right = process.env.BH_KEYS_KEY;
  for (const value of ['', 'zu-kurz']) {
    process.env.BH_KEYS_KEY = value;
    try {
      assert.equal((await (await t.call('/api/status', me)).json()).vault, false);
      for (const res of [await reveal('password'), await t.call('/api/portals', { method: 'POST', ...me, body: entry() }),
        await t.call(`/api/portals/${made.id}`, { method: 'PUT', ...me, body: entry() })]) {
        assert.equal(res.status, 503);
        assert.match((await res.json()).error, /kein Schlüssel/);
      }
      assert.equal((await t.call('/api/portals', me)).status, 200);
    } finally { process.env.BH_KEYS_KEY = right; }
  }
});

test('Ändern: leeres Passwort und fehlende Notiz bleiben, leere Notiz löscht, Wohnung bleibt auch ohne Finanzen', async () => {
  const url = process.env.BH_FINANCE_URL;
  process.env.BH_FINANCE_URL = 'http://127.0.0.1:9';
  try {
    assert.deepEqual(await (await t.call('/api/units', me)).json(), { available: false, items: [] });
    const res = await t.call(`/api/portals/${made.id}`, { method: 'PUT', ...me, body: entry({ password: '', note: undefined, units: [FLAT.unit_key] }) });
    assert.deepEqual((await res.json()).units, [FLAT]);
  } finally { process.env.BH_FINANCE_URL = url; }
  assert.deepEqual(await (await t.call('/api/units', me)).json(), { available: true, items: [FLAT] });
  assert.equal((await (await reveal('password')).json()).value, entry().password);
  await t.call(`/api/portals/${made.id}`, { method: 'PUT', ...me, body: entry({ password: '', note: '' }) });
  assert.deepEqual(await (await reveal('note')).json(), { value: '' });
});

test('nichts davon wurde auf die Konsole geschrieben', () => clean(printed.join('\n'), 'Konsole'));
