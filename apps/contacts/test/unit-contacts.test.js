'use strict';
/** Contacts (21.12.2026): numbers, person/company, links both ways, match for other apps, suggestions from finance. Invented data. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'contacts-'));
const { startApp } = require('./helpers');
const contacts = require('../lib/contacts');
const suggestions = require('../lib/suggestions');
const IBAN = 'DE02120300000000202051';

test('a contact gets C + 6 digits, a person its name from first and last name; checks', () => {
  const firm = contacts.create({ type: 'company', name: 'Muster Versicherung AG', roles: ['insurer', 'creditor'], iban: 'de02 1203 0000 0000 2020 51' }, 'a@beispiel.de');
  assert.match(firm.number, /^C\d{6}$/); assert.equal(firm.iban, IBAN); assert.deepEqual(firm.roles, ['insurer', 'creditor']);
  const p = contacts.create({ type: 'person', first_name: 'Erika', last_name: 'Mustermann' }, 'a@beispiel.de');
  assert.equal(p.name, 'Erika Mustermann'); assert.equal(contacts.get(p.number).id, p.id);
  assert.equal(contacts.update(p.id, { last_name: 'Musterfrau' }).name, 'Erika Musterfrau');
  assert.throws(() => contacts.create({ type: 'robot', name: 'X' }), /Person oder Firma/);
  assert.throws(() => contacts.create({ type: 'company', name: 'X', iban: 'DE00123' }), /IBAN/);
  assert.throws(() => contacts.create({ type: 'company', name: 'X', roles: ['boss'] }), /Rolle/);
  assert.throws(() => contacts.update(p.id, { name: '' }), /Name fehlt/);
});

test('a person works at a company: one link, read from both sides; archive instead of delete', () => {
  const firm = contacts.match({ iban: IBAN }); const p = contacts.list({ q: 'Erika' }).items[0];
  const after = contacts.link(p.id, firm.number, 'works_at');
  assert.equal(after.links[0].label, 'arbeitet bei'); assert.equal(contacts.get(firm.id).links[0].label, 'Mitarbeiter');
  assert.throws(() => contacts.link(p.id, p.number, 'works_at'), /sich selbst/);
  assert.ok(contacts.unlink(after.links[0].id)); assert.equal(contacts.get(p.id).links.length, 0);
  contacts.update(p.id, { archived: true });
  assert.equal(contacts.list({ q: 'Erika' }).items.length, 0); assert.equal(contacts.list({ archived: true }).items.length, 1);
  contacts.update(p.id, { archived: false });
});

test('match for other apps: IBAN first, then name or another spelling', () => {
  contacts.create({ type: 'company', name: 'Praxis Dr. Muster', aliases: 'Zahnarztpraxis Muster, Dr. med. dent. Muster' }, 'a@beispiel.de');
  assert.equal(contacts.match({ name: 'zahnarztpraxis muster' }).name, 'Praxis Dr. Muster');
  assert.equal(contacts.match({ name: 'Wer anders', iban: IBAN }).name, 'Muster Versicherung AG');
  assert.equal(contacts.match({ name: 'Niemand' }), null);
});

test('suggestions: merged by name without legal form, known ones left out, confirm makes a creditor', () => {
  const open = suggestions.absorb([
    { name: 'Stadtwerke Musterstadt GmbH', iban: '', source: 'bank', hits: 12, total_cents: -60000, last_on: '2026-12-01' },
    { name: 'Stadtwerke Musterstadt', iban: '', source: 'payments', hits: 1, total_cents: 5000, last_on: '2026-12-10' },
    { name: 'Muster Versicherung', iban: '', source: 'bank', hits: 4, total_cents: 40000 },
    { name: 'Max Beispiel', iban: '', source: 'bank', hits: 3, total_cents: 900 },
  ]);
  assert.equal(open, 2, 'the insurer is a contact already');
  const s = suggestions.list().find((x) => x.name.startsWith('Stadtwerke'));
  assert.deepEqual([s.hits, s.total_cents, s.type, s.last_on, s.sources.split(',').sort().join()], [13, 65000, 'company', '2026-12-10', 'bank,payments']);
  assert.equal(suggestions.list().find((x) => x.name === 'Max Beispiel').type, 'person');
  const c = suggestions.accept(s.id, {}, 'a@beispiel.de'); assert.deepEqual(c.roles, ['creditor']);
  assert.throws(() => suggestions.accept(s.id), /Schon erledigt/);
  const max = suggestions.list().find((x) => x.name === 'Max Beispiel'); assert.ok(suggestions.dismiss(max.id));
  assert.equal(suggestions.absorb([{ name: 'Max Beispiel', source: 'bank', hits: 9 }]), 0, 'dismissed stays dismissed');
});

test('API: admins only, same origin; other apps with the act-as secret; refresh asks finance', async () => {
  const secretFile = path.join(process.env.DATA_DIR, 'act-as'); fs.writeFileSync(secretFile, 's'.repeat(40)); process.env.BH_ACT_AS_FILE = secretFile;
  const fin = http.createServer((req, res) => { res.setHeader('content-type', 'application/json');
    if (req.headers['x-act-as-secret'] !== 's'.repeat(40)) { res.statusCode = 401; return res.end('{"error":"nein"}'); }
    return res.end(JSON.stringify({ items: [{ name: 'Bäckerei Beispiel', iban: '', source: 'bank', hits: 5, total_cents: 2500, last_on: '2026-12-20' }] })); });
  await new Promise((r) => fin.listen(0, '127.0.0.1', r)); process.env.BH_FINANCE_URL = `http://127.0.0.1:${fin.address().port}`;
  const t = await startApp(); const A = { as: 'admin@beispiel.de', role: 'admin', headers: { origin: t.base } };
  try {
    const made = await (await t.call('/api/contacts', { ...A, method: 'POST', body: { type: 'company', name: 'Hausverwaltung Beispiel' } })).json();
    assert.match(made.number, /^C\d{6}$/);
    assert.equal((await t.call(`/api/contacts/${made.number}`, { ...A, method: 'PATCH', body: { city: 'X' }, headers: { origin: 'https://boese.beispiel.de' } })).status, 403);
    assert.equal((await (await t.call(`/api/contacts/${made.number}`, { ...A, method: 'PATCH', body: { city: 'Musterstadt' } })).json()).city, 'Musterstadt');
    assert.equal((await t.call('/api/contacts', { as: 'u@beispiel.de', role: 'user' })).status, 403);
    const ext = { headers: { 'x-act-as-secret': 's'.repeat(40), 'x-act-as-email': 'admin@beispiel.de', 'x-act-as-role': 'admin' } };
    assert.equal((await (await t.call(`/api/external/contacts/match?name=${encodeURIComponent('Hausverwaltung Beispiel')}`, ext)).json()).contact.number, made.number);
    assert.equal((await t.call('/api/external/contacts', { headers: { ...ext.headers, 'x-act-as-secret': 'f'.repeat(40) } })).status, 401);
    assert.equal((await t.call('/api/external/contacts', { headers: { ...ext.headers, 'x-act-as-role': 'user' } })).status, 403);
    const r = await (await t.call('/api/suggestions/refresh', { ...A, method: 'POST' })).json();
    assert.equal(r.seen, 1); assert.ok((await (await t.call('/api/suggestions', A)).json()).items.some((x) => x.name === 'Bäckerei Beispiel'));
  } finally { await t.close(); fin.close(); delete process.env.BH_ACT_AS_FILE; delete process.env.BH_FINANCE_URL; }
});
