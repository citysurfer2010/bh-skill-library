'use strict';
/** Contracts, terminations and handovers go into the folder of the tenancy (27.12.1). Data made up. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const gateway = require('../lib/gateway');
const filing = require('../lib/filing');

after(() => gateway.setRpc(null));
const asked = [];
/** One flat with the tenancy „Mustermann, Erika“ and two people called Beispiel. */
gateway.setRpc(async (_email, _m, { arguments: a }) => {
  asked.push(a);
  const r = a.tenant === 'Beispiel' ? { problem: 'unklar', code: 'unclear_tenant', candidates: ['x', 'y'] }
    : a.tenant === 'Erika Mustermann' ? { id: `T-${a.sub}`, path: `WE 27 / 06_Vermietung / 260201_Mustermann, Erika / ${a.sub}` } : a.tenant === 'Max Vormieter' ? { id: 'T-alt', path: 'WE 27 / 06_Vermietung / alt' } : { id: 'B', path: 'WE 27 / 06_Vermietung' };
  return { content: [{ type: 'text', text: JSON.stringify(r) }] };
});
const place = (doc_type, over = {}) => filing.target('a@beispiel.de', {}, { main_cat: 'immobilien', doc_type, doc_date: '2026-12-27', links: [{ kind: 'unit', label: 'Musterstraße 3a, WE 27' }], ...over });

test('a termination lies with the rental agreement of its tenant, a handover with the handovers', async () => {
  assert.equal((await place('termination', { sender_name: 'Erika Mustermann' })).id, 'T-mietvertrag');
  assert.equal((await place('rental_agreement', { sender_name: 'Vera Vermieter', links: [{ kind: 'unit', label: 'WE 27' }, { kind: 'contact', label: 'Erika Mustermann' }] })).id, 'T-mietvertrag');
  assert.equal((await place('handover_protocol', { sender_name: 'Erika Mustermann' })).id, 'T-übergabeprotokolle');
});

test('no or an unclear tenant: never guessed, it stays in 06_Vermietung', async () => {
  assert.equal((await place('termination', { sender_name: 'Beispiel' })).id, 'B');
  assert.equal((await place('termination')).id, 'B');
  const two = (label) => place('handover_protocol', { sender_name: 'Erika Mustermann', links: [{ kind: 'unit', label: 'WE 27' }, { kind: 'contact', label }] });
  assert.equal((await two('Max Vormieter')).id, 'B', 'two tenancies'); assert.equal((await two('Beispiel')).id, 'B', 'one name is unclear');
  asked.length = 0; await place('invoice', { sender_name: 'Erika Mustermann' });
  assert.deepEqual([asked.length, asked[0].tenant], [1, undefined], 'other types as before');
});
