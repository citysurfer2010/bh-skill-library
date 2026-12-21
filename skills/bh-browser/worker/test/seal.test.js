'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('node:child_process');
const { unseal, parseKey } = require('../lib/seal');
const testmode = require('../lib/testmode');
const dbmod = require('../lib/db');
const { netGuard, redact, changes, allower, mayPress, mayDownload, documentName } = require('../lib/signed-in');
const guard = require('../lib/guard');
const { sniff, fileName } = require('../lib/file-type');
const { KEY, seal, order } = require('./site/seal');

const full = (over) => order({ origin: 'https://portal.beispiel.de', url: 'https://portal.beispiel.de/login', username: 'erika', password: 'x', ...over });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'bh-browser-seal-'));

test('sealed orders: valid once, for 60 seconds, for the named user only', () => {
  const db = dbmod.open(tmp());
  const open = (sealed, over = {}) => unseal(sealed, { key: KEY, user: 'anna', useNonce: db.useNonce, ...over });
  const s = seal(full());
  assert.equal(open(s).order.username, 'erika');
  assert.equal(open(s).reason, 'replay');
  const now = Math.floor(Date.now() / 1000);
  assert.equal(open(seal(full({ iat: now - 61 }))).reason, 'expired');
  assert.equal(open(seal(full({ iat: now + 30 }))).reason, 'expired');
  assert.ok(open(seal(full({ iat: Date.now() }))).order, 'milliseconds are understood too');
  assert.equal(open(seal(full({ user: 'ben' }))).reason, 'wrong_user');
  assert.equal(open(seal(full(), Buffer.alloc(32, 1))).reason, 'invalid_seal');
  assert.equal(open(seal(full(), KEY, 'anders')).reason, 'invalid_seal');
  assert.equal(open(`${seal(full()).slice(0, -4)}AAAA`).reason, 'invalid_seal');
  assert.equal(open('').reason, 'invalid_seal');
  assert.equal(open(seal(full({ v: 2 }))).reason, 'invalid_seal');
  assert.equal(open(seal(full({ password: '' }))).reason, 'invalid_seal');
  assert.equal(open(seal(full()), { key: null }).reason, 'not_configured');
  db.close();
});

test('the key is 32 bytes as hex or base64', () => {
  assert.equal(parseKey(KEY.toString('hex')).length, 32);
  assert.equal(parseKey(KEY.toString('base64')).length, 32);
  assert.equal(parseKey(KEY.toString('base64url')).length, 32);
  for (const bad of ['', 'kurz', 'a'.repeat(63)]) assert.equal(parseKey(bad), null);
});

test('the test switch works only in tests and the worker refuses to start with it otherwise', () => {
  const u = new URL('http://127.0.0.1:1234/');
  const keep = { ...process.env };
  process.env.BH_BROWSER_TEST_LOOPBACK = '1'; process.env.NODE_ENV = 'production';
  assert.equal(testmode.loopback(u), false); assert.throws(() => testmode.refuseOutsideTests(), /nur in Tests/);
  process.env.NODE_ENV = 'test';
  assert.equal(testmode.loopback(u), true); assert.equal(testmode.loopback(new URL('http://localhost/')), false);
  process.env = keep;
  for (const value of ['1', '0', '']) {
    const run = spawnSync(process.execPath, [path.join(__dirname, '../server.js')], { env: { PATH: process.env.PATH, NODE_ENV: 'production', BH_BROWSER_TEST_LOOPBACK: value, DATA_DIR: tmp(), PORT: '0' }, timeout: 15_000, encoding: 'utf8' });
    assert.ok(run.status > 0, `refused with "${value}"`); assert.match(run.stderr, /nur in Tests/);
  }
});

test('request guard: the password goes once, to the portal only', () => {
  const g = netGuard(allower(['https://portal.beispiel.de']), 'ge heim&1');
  const req = (url, body = '', { headers = {}, method, type = 'fetch' } = {}) => ({ url: () => url, method: () => method || (body ? 'POST' : 'GET'), headers: () => headers, resourceType: () => type, postDataBuffer: () => (body ? Buffer.from(body) : null), isNavigationRequest: () => false, frame: () => ({ parentFrame: () => null }) });
  g.phase = 'login';
  assert.equal(g.allow(req('https://cdn.beispiel.de/a.js', '', { type: 'script' })), true);
  assert.equal(g.allow(req('https://cdn.beispiel.de/a.js?p=ge%20heim%261', '', { type: 'script' })), false);
  assert.equal(g.allow(req('https://boese.beispiel.de/', '', { headers: { authorization: `Basic ${Buffer.from('a:ge heim&1').toString('base64')}` } })), false);
  assert.equal(g.allow(req('https://boese.beispiel.de/', '', { headers: { 'x-token': 'ge heim&1' } })), false);
  delete g.flags.foreign;
  assert.equal(g.allow(req('https://statistik.beispiel.de/p', 'x=1')), false); assert.equal(g.flags.foreign, undefined, 'a beacon is only dropped');
  assert.equal(g.allow(req('https://boese.beispiel.de/', 'p=ge+heim%261')), false); assert.equal(g.flags.foreign, true);
  assert.equal(g.allow(req('https://portal.beispiel.de/l?p=ge%20heim%261')), false); assert.equal(g.flags.leak, true);
  assert.equal(g.allow(req('https://portal.beispiel.de/l', 'p=ge+heim%261')), true);
  assert.equal(g.allow(req('https://portal.beispiel.de/l', '{"p":"ge heim&1"}')), false, 'a second time');
  assert.equal(g.allowStatus(req('https://portal.beispiel.de/l', 'p=ge+heim%261'), 307), false);
  assert.equal(g.answer, 307);
  g.phase = 'signed';
  assert.equal(g.allow(req('https://cdn.beispiel.de/a.css')), true);
  for (const method of ['PUT', 'PATCH', 'DELETE']) assert.equal(g.allow(req('https://portal.beispiel.de/x', '', { method })), false, method);
  assert.equal(g.allow(req('https://boese.beispiel.de/?x=ge%20heim%261')), false);
});

test('answers are redacted, changing buttons are known, files are judged by content', () => {
  assert.deepEqual(redact({ a: 'x geheim y', b: ['q=geheim'], base64: 'geheim' }, ['geheim']), { a: 'x ••• y', b: ['q=•••'], base64: 'geheim' });
  for (const text of ['Daten speichern', 'Passwort ändern', 'Vertrag stornieren', 'SEPA widerrufen']) assert.equal(changes({ text }), true, text);
  for (const text of ['Dokumente anzeigen', 'Abrechnung herunterladen', 'Weiter', 'Adresse']) assert.equal(changes({ text }), false, text);
  assert.equal(sniff(Buffer.from('<html>')), null); assert.equal(sniff(Buffer.from('<svg/>')), null);
  assert.equal(sniff(Buffer.from('%PDF-1.7')).mimeType, 'application/pdf');
  assert.equal(fileName('attachment; filename="../../x.exe"', 'https://a.beispiel.de/', ['pdf']), '_.._x.exe.pdf');
  assert.equal(fileName("attachment; filename*=UTF-8''Z%C3%A4hler.pdf", 'https://a.beispiel.de/', ['pdf']), 'Zähler.pdf');
  assert.equal(fileName('', 'https://a.beispiel.de/doc/42', ['png']), '42.png');
});

test('www and the bare name are the same portal over https only; no other host of the same domain', () => {
  const allows = allower(['https://beispiel.de', 'https://www.anderes.beispiel.de']);
  for (const u of ['https://beispiel.de/a', 'https://www.beispiel.de/b', 'https://anderes.beispiel.de/']) assert.equal(allows(u), true, u);
  for (const u of ['http://www.beispiel.de/', 'https://login.beispiel.de/', 'https://beispiel.de:8443/', 'https://wwwbeispiel.de/', 'nichts']) assert.equal(allows(u), false, u);
  assert.equal(allower(['http://beispiel.de'])('http://www.beispiel.de'), false);
});

test('in a portal only links and looking buttons', () => {
  for (const d of [{ tag: 'a', href: 'https://beispiel.de/x', text: 'Protokoll' }, { tag: 'button', text: 'Dokument öffnen' }, { tag: 'button', text: 'Weiter' }, { tag: 'button', text: '3' }, { tag: 'div', role: 'tab', text: 'Verträge' }]) assert.equal(mayPress(d), true, d.text);
  for (const d of [{ tag: 'input', type: 'checkbox', text: 'anzeigen' }, { tag: 'input', type: 'text' }, { tag: 'button', text: 'OK' }, { tag: 'a', href: 'https://beispiel.de/#', text: 'Mandat' }, { tag: 'a', href: 'https://beispiel.de/x', text: 'Vertrag löschen' }]) assert.equal(mayPress(d), false, d.text);
});

test('the guard answers with the address asked for, not the one it saw first', async () => {
  let calls = 0;
  guard.setLookup(async () => { calls += 1; return [{ address: '93.184.216.34', family: 4 }]; });
  assert.equal((await guard.check('https://portal.beispiel.de/eins?a=1')).url, 'https://portal.beispiel.de/eins?a=1');
  assert.equal((await guard.check('https://portal.beispiel.de/zwei')).url, 'https://portal.beispiel.de/zwei');
  assert.equal(calls, 1);
  guard.setLookup();
});

test('a dropped fetch is named only for the same main domain', () => {
  const g = netGuard(allower(['https://login.beispiel.de']), 'geheim', 'https://login.beispiel.de');
  const req = (url, type = 'fetch') => ({ url: () => url, method: () => 'GET', headers: () => ({}), resourceType: () => type, postDataBuffer: () => null, isNavigationRequest: () => false });
  g.phase = 'login';
  for (const [u, type] of [['https://tracker.example.org/p'], ['https://beispiel.example.org/p'], ['https://bild.beispiel.de/x.png', 'image']]) assert.equal(g.allow(req(u, type)), false);
  assert.equal(g.siblingHost, '');
  assert.equal(g.allow(req('https://api.beispiel.de/token', 'xhr')), false);
  assert.equal(g.siblingHost, 'api.beispiel.de'); assert.equal(g.flags.foreign, undefined);
});

test('weiter and anzeigen only as whole words; setting up, granting and damage reports stay closed', () => {
  for (const text of ['Weiter', 'Alle anzeigen', 'Weiter >']) assert.equal(mayPress({ tag: 'button', text }), true, text);
  for (const text of ['Weiterleiten', 'Weiterempfehlen', 'Anzeigenauftrag', 'Schaden anzeigen', 'Lastschrift einrichten', 'Vollmacht erteilen', 'Weiter und Zustimmung erteilen']) assert.equal(mayPress({ tag: 'button', text }), false, text);
});

test('form buttons count for a download only with the whole text and without fields', () => {
  const d = (over) => ({ tag: 'button', type: 'submit', inForm: true, text: 'Herunterladen', ...over });
  for (const over of [{}, { text: ' Download ' }, { text: 'PDF öffnen' }, { tag: 'input', type: 'submit', text: 'PDF anzeigen' }]) assert.equal(mayDownload(d(over)), true, JSON.stringify(over));
  for (const over of [{ text: 'Jetzt herunterladen und senden' }, { formHasFields: true }, { name: 'delete' }, { id: 'save' }, { tag: 'input', type: 'checkbox' }]) assert.equal(mayDownload(d(over)), false, JSON.stringify(over));
});

test('document buttons and folder rows: the rules', () => {
  const b = (text, over) => ({ tag: 'button', type: 'button', text, ...over });
  for (const text of ['Jahresabrechnung 2025 WE 7.pdf 14.10.2026 69.0 KB', 'Foto.JPEG', 'Plan.tif 1 MB']) assert.equal(mayDownload(b(text)), true, text);
  assert.equal(documentName('Jahresabrechnung 2025 WE 7.pdf 14.10.2026 69.0 KB'), 'Jahresabrechnung 2025 WE 7.pdf');
  for (const d of [b('Datei.pdf löschen'), b('Datei.pdf senden'), b('Datei.pdfx'), b('Liste.xlsx'), b('.pdf'), b('Datei.pdf', { formHasFields: true }), b('Datei.pdf', { name: 'delete' }), b('Datei.pdf', { title: 'Datei hochladen' })]) assert.equal(mayDownload(d), false, d.text);
  const row = (text, over) => ({ tag: 'div', clickable: true, text, ...over });
  for (const d of [row('Abrechnungen (7)'), row('Sonstiges', { expandable: true })]) assert.equal(mayPress(d), true, d.text);
  for (const d of [row('Einstellungen'), row('Herunterladen'), row(''), row('Speichern (2)'), row('', { expandable: true })]) assert.equal(mayPress(d), false, d.text);
});

test('paging links count only inside a page navigation', () => {
  const a = (text, over) => ({ tag: 'a', text, href: 'https://beispiel.de/liste#', ...over });
  for (const text of ['2', '›', '»', 'Weiter', 'Nächste']) assert.equal(mayPress(a(text, { pager: true })), true, text);
  for (const text of ['2', '»', 'Weiter']) assert.equal(mayPress(a(text)), false, text);
  assert.equal(mayPress(a('Einträge pro Seite')), true); assert.equal(mayPress(a('Mandat', { pager: true })), false);
});
