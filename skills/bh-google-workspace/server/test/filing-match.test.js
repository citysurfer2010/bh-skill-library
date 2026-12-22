'use strict';
/** Never another tenant's or another house's folder (22.12.2026): every name part, one folder only, street with house number. Drive is faked. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bestProperty } = require('../lib/filing-match.js');
const { KINDS, target } = require('../lib/filing-rules.js');

const HOUSE = '10999, Berlin, Musterstraße 3a, WE 27';
async function tenancy(tenant, folders, rooms = {}) {
  const tree = { R: [['P', HOUSE]], P: [['V', '06_Vermietung']], V: folders.map((name, i) => [`T${i}`, name]) };
  Object.entries(rooms).forEach(([room, inside], i) => { tree.V.push([`Z${i}`, room]); tree[`Z${i}`] = inside.map((name, k) => [`Z${i}T${k}`, name]); });
  const drive = { children: async (id) => (tree[id] || []).map(([fid, name]) => ({ id: fid, name })) };
  return target({ roots: [{ id: 'R' }], property: 'Musterstraße 3a, WE 27', kind: 'mieter', tenant, drive, kinds: KINDS });
}
const taken = (r) => r.path?.split(' / ').slice(2).join(' / ');
const unclear = (r, why) => assert.equal(r.code, 'unclear_tenant', `${why}: ${JSON.stringify(r)}`);

test('tenant: every name part has to match, one common word is not enough', async () => {
  unclear(await tenancy('Erika Mustermann', ['250501_Beispiel, Erika']), 'only the first name');
  const r = await tenancy('Erika Mustermann', ['240101_Beispiel, Erika', '250501_Mustermann, Erika']);
  assert.equal(taken(r), '250501_Mustermann, Erika');
});

test('tenant: particles alone are never a hit', async () => {
  for (const tenant of ['von', 'van de', 'zu']) assert.equal(taken(await tenancy(tenant, ['250501_von der Beispiel, Erika'])), '', tenant);
  const other = await tenancy('von Mustermann', ['250501_von Beispiel, Erika']);
  assert.equal(taken(other), '', 'a shared particle is not even a near hit');
});

test('tenant: more than one folder is unclear, never the latest', async () => {
  const r = await tenancy('Mustermann', ['240101_Mustermann, Max', '250501_Mustermann, Erika']);
  unclear(r, 'two tenancies');
  assert.equal(r.id, undefined);
  assert.equal(r.candidates.length, 2);
  unclear(await tenancy('Mustermann', [], { '01_Zimmer 1': ['250501_Mustermann, Erika'], '02_Zimmer 2': ['260101_Mustermann, Erika'] }), 'two rooms');
});

test('tenants: the folder has to name every family name', async () => {
  assert.equal(taken(await tenancy('Mustermann Beispiel', ['250501_Mustermann, Erika & Beispiel, Max', '240101_Mustermann, Max'])), '250501_Mustermann, Erika & Beispiel, Max');
  unclear(await tenancy('Mustermann Beispiel', ['250501_Mustermann, Erika']), 'one of two names');
});

test('tenant: word boundaries know every letter', async () => {
  assert.equal(taken(await tenancy('Böse', ['250501_Bö, Erika'])), '');
  assert.equal(taken(await tenancy('Bö', ['250501_Böse, Erika'])), '');
  assert.equal(taken(await tenancy('Ren', ['250501_René, Erika'])), '');
  assert.equal(taken(await tenancy('Erika Böse', ['250501_Böse, Erika'])), '250501_Böse, Erika');
});

const pick = (names, query) => { const r = bestProperty(names.map((name) => ({ name })), query); return r.folder?.name || (r.unclear ? 'unclear' : 'none'); };

test('property: street and house number, a shared city or street is not enough', () => {
  const one = ['12345, Musterstadt, Musterstraße 3, WE 5'];
  for (const query of ['Musterstadt', '12345 Musterstadt, Beispielweg 3', 'Musterstraße', 'Musterstraße 4', 'Musterstraße 3a, WE 5', 'Neue Musterstraße 3', 'Beispielweg 3, WE 5']) assert.equal(pick(one, query), 'none', query);
  for (const query of ['Musterstr. 3', 'Musterstr.3, WE 05', 'Muster Str 3', 'Musterstraße 3, 12345 Musterstadt, Wohnung 5', 'Musterstraße 3 WE 5']) assert.equal(pick(one, query), one[0], query);
});

test('property: several flats in the house need the flat number', () => {
  const house = ['10999, Berlin, Musterstraße 3a, WE 27', '10999, Berlin, Musterstraße 3a, WE 28'];
  assert.equal(pick(house, 'Musterstraße 3a'), 'unclear');
  assert.equal(pick(house, 'Musterstraße 3 a, WE 28'), house[1]);
  assert.equal(pick(house, 'Musterstraße 3a, WE 99'), 'none');
  assert.equal(pick(['10999, Berlin, Musterstraße 3a, WE 27+28', '10999, Berlin, Musterstraße 3a, WE 29'], 'Musterstraße 3a, WE 28'), '10999, Berlin, Musterstraße 3a, WE 27+28');
});

test('groups above the tenancies: rooms, single flats and parking spaces are looked into, a tenant called Zimmerer is not a room', async () => {
  assert.equal(taken(await tenancy('Beispiel', [], { 'WE 27': ['250501_Mustermann, Erika'], 'WE 27A': ['240101_Beispiel, Max'], Stellplatz: [] })), 'WE 27A / 240101_Beispiel, Max');
  assert.equal(taken(await tenancy('Mustermann', [], { '200101_Zimmerer, Max': ['01_Mustermann Unterlagen'], '02_Zimmer 2': ['250501_Mustermann, Erika'] })), '02_Zimmer 2 / 250501_Mustermann, Erika');
});
