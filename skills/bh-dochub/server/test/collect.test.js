'use strict';
/** Collect and status over the mails: DocHub itself is not set up here. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { state, reset, mail, run, signer } = require('./fake.js');
const { match } = require('../lib/match.js');

test.beforeEach(reset);
const prepared = () => run('prepare', { source: 'D000001', signers: [signer], case: 'V000001', tenancy: 'RA-0001' }).then(() => state.files[0].name);

test('only the exact sender counts, look-alikes are ignored', async () => {
  mail('mail0001', 'FINALIZED: a.pdf', ['a.pdf'], { from: 'DocHub <no-reply@dochub.com.example.org>' });
  mail('mail0002', 'FINALIZED: b.pdf', ['b.pdf'], { from: '"no-reply@dochub.com" <x@beispiel.de>' });
  mail('mail0003', 'FINALIZED: c.pdf', ['c.pdf'], { from: 'noreply@dochub.com' });
  mail('mail0004', 'FINALIZED: d.pdf', ['d.pdf'], { auth: 'mx; dmarc=fail' });
  assert.match(await run('status', {}), /Keine DocHub-Vorgänge gefunden\./);
  assert.match(await run('collect', { apply: true }), /Keine fertigen/);
  await assert.rejects(run('collect', { messageId: 'mail0001', case: 'V000001', apply: true }), /keine FINALIZED/);
  assert.equal(state.filed.length, 0);
});

test('status: waiting with days, finished with filing state and reference', async () => {
  const name = await prepared();
  mail('mail0001', 'ACTION NEEDED: Vollmacht.pdf', [], { at: Date.now() - 3 * 86_400_000 });
  let out = await run('status', {});
  assert.match(out, /Wartet: 2, fertig: 0/);
  assert.match(out, /wartet 3 Tage \| Vollmacht\.pdf .*kein privater Bezug/);
  assert.match(out, /vorbereitet, nicht gesendet 0 Tage .*Bezug: V000001, RA-0001/);
  mail('mail0002', `FINALIZED: ${name}`, [name]);
  out = await run('status', {});
  assert.match(out, /Wartet: 1, fertig: 1/);
  assert.match(out, /noch nicht abgelegt \| Bezug: V000001, RA-0001 \| messageId mail0002/);
  await run('collect', { apply: true });
  assert.match(await run('status', {}), /abgelegt D000001/);
});

test('preview changes nothing; apply files once, links the case and sets the contract only when empty', async () => {
  const name = await prepared();
  mail('mail0001', `FINALIZED: ${name}`, [name]);
  const dry = await run('collect', {});
  assert.match(dry, /Vorschau, nichts geändert/);
  assert.match(dry, /_Signed\.pdf abgelegt, Bezug V000001, RA-0001/);
  assert.equal(state.filed.length + state.links.length + state.patches.length, 0);
  assert.match(await run('collect', { apply: true }), /abgelegt als D000001; mit V000001 verknüpft; Vertrag bei RA-0001 eingetragen/);
  const sent = state.filed[0];
  assert.match(sent.title, /_Mustermann_Signed$/);
  assert.doesNotMatch(sent.file_name, /^\d{6}_|Signed.*Signed/);
  assert.deepEqual([sent.doc_type, sent.unit.ref], ['rental_agreement', 'muster-we1']);
  assert.match(sent.key, /^dochub:mail0001:0:[0-9a-f]{12}$/);
  assert.deepEqual(state.patches, [{ version: 3, document_ref: 'D000001' }]);
  assert.equal(state.files[0].appProperties.filed, 'D000001');
  assert.match(await run('collect', { apply: true }), /nichts getan, schon abgelegt als D000001/);
  assert.equal(state.filed.length, 1);
  assert.equal(state.patches.length, 1);
});

test('business documents are only suggested; a named reference files them', async () => {
  mail('mail0001', 'FINALIZED: Verwaltervertrag_Beispielweg-9.pdf', ['Verwaltervertrag_Beispielweg-9.pdf']);
  mail('mail0002', 'FINALIZED: Vollmacht_Mustermann.pdf', ['Vollmacht_Mustermann.pdf']);
  const out = await run('collect', { apply: true });
  assert.match(out, /Verwaltervertrag.*NICHT abgelegt, kein privater Bezug erkannt/);
  assert.match(out, /Vollmacht.*NICHT abgelegt, nur der Nachname passt, Vorschlag RA-0001/);
  assert.equal(state.filed.length, 0);
  await assert.rejects(run('collect', { case: 'V000001', apply: true }), /documentId oder messageId/);
  await assert.rejects(run('collect', { messageId: 'mail0002', case: 'V000009', apply: true }), /nicht gefunden/);
  assert.match(await run('collect', { messageId: 'mail0002', unit: 'U-0001', apply: true }), /abgelegt als D000001/);
  assert.equal(state.filed[0].unit.ref, 'muster-we1');
  assert.equal(state.patches.length, 0);
});

test('several files in one mail, "and N other", and a missing attachment', async () => {
  const a = 'Nachtrag_Musterstrasse-3a_Mustermann.pdf';
  mail('mail0001', `FINALIZED: ${a} … and 1 other`, [a, 'Angebot_Firma.pdf']);
  mail('mail0002', 'FINALIZED: Protokoll_V000001.pdf', []);
  const out = await run('collect', { apply: true });
  assert.match(out, /Nachtrag.*abgelegt als D000001; .*kein Mietvertrag/);
  assert.match(out, /Angebot_Firma.*NICHT abgelegt/);
  assert.match(out, /Protokoll_V000001\.pdf .*kein PDF angehängt/);
  assert.equal(state.filed.length, 1);
  assert.match(await run('status', {}), /Protokoll_V000001\.pdf .*ohne Anhang/);
});

test('a signed file is not named Signed twice; an app that is down is named', async () => {
  mail('mail0001', 'FINALIZED: V000001_Plan_signed.pdf', ['V000001_Plan_signed.pdf']);
  state.down.add('properties');
  const out = await run('collect', { apply: true });
  assert.match(out, /abgelegt als D000001; mit V000001 verknüpft/);
  assert.match(out, /Nicht geprüft, Wohnungen/);
  assert.equal(state.filed[0].title, 'V000001_Plan_Signed');
});

test('matching is sure only for numbers or a full address', () => {
  const data = { cases: [{ number: 'V000001', title: 'Wasserschaden Keller' }], tenancies: state.tenancies, units: [{ number: 'U-0001', street: 'Musterstraße', house_no: '3a' }, { number: 'U-0002', street: 'Musterstraße', house_no: '3a' }] };
  assert.equal(match('261201_Mietvertrag_Musterstr-3a_Mustermann.pdf', data).sure, true);
  assert.equal(match('Info_Musterstraße 3a.pdf', data).sure, false);
  assert.equal(match('Wasserschaden_Keller.pdf', data).sure, false);
  assert.equal(match('RA-0001.pdf', data).tenancy, 'RA-0001');
  assert.equal(match('Extra-12345.pdf', data), null);
});

test('an address alone is only a suggestion, the house number follows the street', async () => {
  const data = { cases: [], tenancies: state.tenancies, units: [{ number: 'U-0001', street: 'Musterstraße', house_no: '3a' }] };
  assert.equal(match('WEG-Protokoll_Musterstr-3a.pdf', data).sure, false);
  assert.equal(match('Musterstr_Nachtrag_3a_Mustermann.pdf', data).sure, false);
  await run('prepare', { source: 'D000001', signers: [signer], kind: 'WEG-Protokoll', object: 'Musterstraße 3a', person: 'Gemeinschaft' });
  const { name } = state.files[0];
  mail('mail0001', `FINALIZED: ${name}`, [name]);
  assert.match(await run('collect', { apply: true }), /NICHT abgelegt, nur die Anschrift passt/);
  assert.equal(state.filed.length, 0);
});
