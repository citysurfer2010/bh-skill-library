'use strict';
/** The company of a case: from BH Kontakte or created there, with phone, e-mail and how many cases it has already. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir, startApp } = require('./helpers');
const { startStubs } = require('./stubs');

process.env.DATA_DIR = tmpDir();
const cases = require('../lib/cases');
const { closeDb } = require('../lib/db');

const me = { email: 'erika@beispiel.de', role: 'admin' };
const contact = { number: 'C000002', name: 'Muster Sanitär', phone: '030 000000', mobile: '', email: 'info@beispiel.de', iban: '' };
let stubs; let t;
before(async () => {
  stubs = await startStubs((c) => (c.path === '/contacts/C000002' ? contact : c.path === '/contacts' && c.method === 'POST' ? { number: 'C000009', ...c.body } : null));
  t = await startApp();
});
after(async () => { await t.close(); await stubs.close(); closeDb(); });
const call = async (url, method = 'GET', body) => { const r = await t.call(`/api${url}`, { method, body, as: me.email, role: 'admin' }); return { status: r.status, body: await r.json() }; };

test('new company is created in BH Kontakte; a name is needed', async () => {
  const made = await call('/contacts', 'POST', { name: 'Neue Firma Muster', phone: '030 111', email: 'neu@beispiel.de' });
  assert.equal(made.status, 201); assert.equal(made.body.ref, 'C000009');
  assert.deepEqual([stubs.calls.at(-1).body.type, stubs.calls.at(-1).body.roles], ['company', ['craftsman']]);
  assert.equal((await call('/contacts', 'POST', {})).status, 400);
});

test('contact of a case: phone, e-mail and the number of cases it is in, private ones of others not counted', async () => {
  const mk = (extra, actor = me) => cases.create({ title: 'a', type: 'damage', assignee_kind: 'me', checklist: false, ...extra }, actor);
  mk({ fields: { company: { ref: 'C000002', label: 'x' } } });
  mk({ fields: { company: { ref: 'C000002', label: 'x' } } });
  mk({ fields: { company: { ref: 'C000002', label: 'x' } }, private: true }, { email: 'max@beispiel.de', role: 'admin' });
  assert.deepEqual((await call('/contacts/C000002')).body, { ref: 'C000002', name: 'Muster Sanitär', phone: '030 000000', email: 'info@beispiel.de', cases: 2 });
  assert.equal((await call('/contacts/x')).status, 400);
});
