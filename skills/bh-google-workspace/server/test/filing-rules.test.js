'use strict';
/** Filing rules of property documents (21.12.2026): kinds, finding the folder, creating only on request, roots per login. Drive is faked. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'filing-'));
const gapi = require('../lib/gapi.js');
let mock; gapi.gapiJSON = (...a) => mock(...a); // before the tools load: some of them keep gapiJSON as it was
const rulesTool = require('../tools/drive/filing-rules.js');
const targetTool = require('../tools/drive/filing-target.js');
const placesTool = require('../tools/drive/places.js');
const { KINDS } = require('../lib/filing-rules.js');
const { TOOLS } = require('../tools/index.js');

const D = 'application/vnd.google-apps.folder';
const tree = { ROOT000001: [['P1', '10999, Berlin, Musterstraße 3a, WE 27'], ['P2', '10999, Berlin, Musterstraße 3a, WE 28'], ['P3', '12345, Musterstadt, Beispielweg 1, WE 5'], ['V', '#_Vorlage']],
  P1: [['B', '07_Buchhaltung'], ['M', '06_Vermietung']], B: [['R', '01_Rechnungen']], R: [['R26', '2026']], M: [['Z1', '01_Zimmer 1']], Z1: [['T1', '250501_Beispiel, Erika']], P3: [['X', '09_Sonstiges']] };
let fakeDrive = undefined; let seq = 0; const created = [];
mock = async (method, url, body) => {
  if (method === 'POST') { const id = `N${seq += 1}`; created.push(body.name); (tree[body.parents[0]] ||= []).push([id, body.name]); return { status: 200, data: { id, name: body.name } }; }
  const meta = /\/files\/([^?]+)\?/.exec(url);
  if (meta) return { status: 200, data: { id: meta[1], driveId: meta[1] === 'ROOT000001' ? fakeDrive : undefined } };
  const parent = /'([^']+)' in parents/.exec(decodeURIComponent(url))[1];
  return { status: 200, data: { files: (tree[parent] || []).map(([id, name]) => ({ id, name, mimeType: D, driveId: id === 'P3' ? 'SECRET' : undefined })) } };
};
const data = (r) => JSON.parse(r.content[0].text);
const find = (a) => targetTool.handler({ kind: 'rechnung', ...a }).then(data);

test('registered with the gateway names, rules list every kind with path and file name rule', async () => {
  for (const n of ['drive_filing_rules', 'drive_filing_target', 'drive_places']) assert.ok(TOOLS[n], n);
  const r = data(await rulesTool.handler({}));
  assert.deepEqual(r.kinds.map((k) => k.kind), Object.keys(KINDS));
  assert.deepEqual(r.kinds.find((k) => k.kind === 'rechnung').path, ['07_Buchhaltung', '01_Rechnungen']);
  assert.match(r.fileName.pattern, /^JJMMTT_Absender/); assert.match(r.fileName.rule, /_Paid/);
});

test('places: empty at first, set replaces the list for this login, bad ids are refused', async () => {
  assert.deepEqual(data(await placesTool.handler({ action: 'get' })), { roots: [] });
  assert.equal((await find({ property: 'Musterstraße 3a WE 27' })).code, 'no_roots');
  assert.deepEqual(data(await placesTool.handler({ action: 'set', roots: [{ id: 'ROOT000001', label: 'Wohnungen' }] })), { roots: [{ id: 'ROOT000001', label: 'Wohnungen' }] });
  assert.deepEqual(data(await placesTool.handler({ action: 'get' })).roots[0].id, 'ROOT000001');
  await assert.rejects(placesTool.handler({ action: 'set', roots: [{ id: 'a b/c' }] }), /Ordner-Id/);
  assert.equal((await placesTool.handler({ action: 'set' })).isError, true);
});

test('target: right flat by street and WE, year folder, unclear, unknown, fallback and tenants; reads only', async () => {
  const r = await find({ property: 'Musterstr. 3a, Wohnung 27', year: '2026' });
  assert.equal(r.id, 'R26'); assert.equal(r.path, '10999, Berlin, Musterstraße 3a, WE 27 / 07_Buchhaltung / 01_Rechnungen / 2026');
  assert.deepEqual(r.property, { key: 'P1', label: '10999, Berlin, Musterstraße 3a, WE 27' }); assert.equal(r.complete, true);
  assert.equal((await find({ property: 'Musterstraße 3a, WE 27', year: '2030' })).id, 'R'); assert.match((await find({ property: 'Musterstraße 3a, WE 27', year: '2030' })).notes.join(), /Kein Jahresordner 2030/);
  const unclear = await find({ property: 'Musterstraße 3a' }); assert.equal(unclear.code, 'unclear'); assert.equal(unclear.candidates.length, 2);
  const none = await find({ property: 'Irgendwo 9' }); assert.equal(none.code, 'not_found'); assert.ok(!none.available.some((n) => n.startsWith('#')));
  assert.equal((await find({ property: 'Beispielweg 1 WE 5', kind: 'vertrag' })).id, 'X');
  assert.match((await find({ property: 'Musterstraße 3a WE 27', kind: 'mieter', tenant: 'Erika Beispiel' })).path, /06_Vermietung \/ 01_Zimmer 1 \/ 250501_Beispiel, Erika$/);
  assert.equal((await targetTool.handler({ property: 'x', kind: 'quatsch' })).isError, true);
  assert.deepEqual(created, []);
});

test('target with create: makes the missing levels and the year folder, never twice', async () => {
  const a = await find({ property: 'Musterstraße 3a WE 27', kind: 'kontoauszug', year: '2026', create: true });
  assert.match(a.path, /07_Buchhaltung \/ 02_Kontoauszüge \/ 2026$/); assert.deepEqual(created, ['02_Kontoauszüge', '2026']);
  const b = await find({ property: 'Musterstraße 3a WE 27', kind: 'kontoauszug', year: '2026', create: true });
  assert.equal(b.id, a.id); assert.equal(created.length, 2);
});

test('protected Shared Drives: roots and folders of blocked drives stay invisible, also for create, names and places', async () => {
  const none = (r) => assert.equal(r.isError, undefined);
  fakeDrive = 'LOCKED'; // the root sits in a drive the gateway blocks
  const refused = await targetTool.handler({ property: 'Musterstraße 3a WE 27', kind: 'rechnung', _blockProtectedDrives: ['LOCKED'] });
  assert.equal(data(refused).code, 'no_roots'); assert.doesNotMatch(refused.content[0].text, /Musterstraße/);
  const lock = await placesTool.handler({ action: 'set', roots: [{ id: 'ROOT000001' }], _blockProtectedDrives: ['LOCKED'] });
  assert.equal(lock.isError, true); assert.match(lock.content[0].text, /Geschäftsführung/);
  assert.deepEqual(data(await placesTool.handler({ action: 'get', _blockProtectedDrives: ['LOCKED'] })), { roots: [] });
  const before = created.length;
  assert.equal((await targetTool.handler({ property: 'Musterstraße 3a WE 27', kind: 'kontoauszug', create: true, _blockProtectedDrives: ['LOCKED'] })).content[0].text.includes('Musterstraße'), false);
  assert.equal(created.length, before);
  fakeDrive = undefined; // open root, but one property folder lies in a blocked drive: not found, not listed in the answers
  const hidden = await find({ property: 'Beispielweg 1 WE 5', _blockProtectedDrives: ['SECRET'] });
  assert.equal(hidden.code, 'not_found'); assert.ok(!hidden.available.some((n) => /Beispielweg/.test(n)));
  none(await placesTool.handler({ action: 'get' }));
});

test('places: limits of the list and of the id, label cut, file readable only by the owner', async () => {
  await assert.rejects(placesTool.handler({ action: 'set', roots: [{ id: 'kurz' }] }), /10 bis 100/);
  await assert.rejects(placesTool.handler({ action: 'set', roots: Array.from({ length: 21 }, (_, i) => ({ id: `ROOT${String(i).padStart(8, '0')}` })) }), /Höchstens 20/);
  const r = data(await placesTool.handler({ action: 'set', roots: [{ id: 'ROOT000001', label: 'x'.repeat(300) }] }));
  assert.equal(r.roots[0].label.length, 120);
  assert.equal(fs.statSync(require('../lib/drive-places.js').FILE()).mode & 0o777, 0o600);
});

test('the Heizkostenabrechnung of a flat goes where its Hausgeld statement goes (21.12.2026)', () => {
  assert.match(KINDS.hausgeld.what, /Heizkostenabrechnung/);
  assert.deepEqual(KINDS.hausgeld.path.map((l) => l.make), ['01_Objektunterlagen', '03_Hausgeldabrechnungen, Wirtschaftspläne']);
});

test('mieter with sub: the operating cost statement goes into the existing subfolder of the tenancy, never a made one', async () => {
  await placesTool.handler({ action: 'set', roots: [{ id: 'ROOT000001' }] });
  const ask = () => find({ property: 'Musterstraße 3a WE 27', kind: 'mieter', tenant: 'Beispiel', sub: 'nebenkosten', year: '2025' });
  assert.match((await ask()).path, /250501_Beispiel, Erika$/, 'no such subfolder: the tenancy folder');
  tree.T1 = [['S1', '01_Mieterakte'], ['S4', '04_Nebenkostenabrechnung']];
  const before = created.length;
  assert.match((await ask()).path, /250501_Beispiel, Erika \/ 04_Nebenkostenabrechnung$/);
  assert.equal(created.length, before);
});
