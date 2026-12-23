'use strict';
/** DMS archive and case: outgoing post and proof once, made up for when the DMS was away, a DMS document only linked. Fakes only. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fx, setup, teardown, web, app, make, ready, review, run, get, sent, reset } = require('./fixture');
const archive = require('../lib/archive');
const proof = require('../lib/proof');
const shipments = require('../lib/shipments');

before(setup); after(teardown); beforeEach(() => { reset(); fx.dms = []; });

test('Nach dem Versand: PDF als ausgehende Post und Versandnachweis, Vorgang bekommt Verweise und Kommentar', async () => {
  const s = await ready({ case_ref: 'V000001', context: 'Musterstraße 3a, Wohnung 2', unit_key: 'w2' });
  await run([s]);
  const [doc, note] = fx.dms;
  assert.equal(fx.dms.length, 2);
  assert.deepEqual([doc.title, doc.main_cat, doc.doc_type, doc.amount_cents, doc.case_ref, doc.unit.ref, doc.recipient.name], [s.title, 'immobilien', 'operating_costs', 12000, 'V000001', 'w2', 'Erika Mustermann']);
  assert.match(note.title, /^Versandnachweis/);
  assert.ok(Buffer.from(note.base64, 'base64').subarray(0, 5).toString() === '%PDF-');
  const now = await get(s);
  assert.deepEqual([now.archive_state, now.attachments[0].document_ref, now.proof_ref, now.case_noted], ['done', 'D000001', 'D000002', true]);
  assert.deepEqual(fx.caseCalls.map(([m, u]) => `${m} ${u}`), ['POST /cases/V000001/links', 'POST /cases/V000001/links', 'POST /cases/V000001/comments']);
  assert.ok(fx.caseCalls.every(([m]) => m !== 'PATCH'), 'the status is not changed on its own');
  await archive.after(s.number, { email: 'admin@beispiel.de' }); await archive.catchUp();
  assert.equal(fx.dms.length, 2, 'repeatable, never twice');
  assert.equal(fx.caseCalls.length, 3);
});

test('Vorgang: „auf Versendet setzen“ ist ein eigener Knopf mit Weg und Datum', async () => {
  const s = await ready({ case_ref: 'V000001' });
  assert.equal((await web(`/api/shipments/${s.number}/case`)).data.can_mark, false, 'erst nach dem Versand');
  await run([s]);
  assert.equal((await web(`/api/shipments/${s.number}/case`)).data.can_mark, true);
  assert.equal((await web(`/api/shipments/${s.number}/case/sent`, 'POST', {})).status, 200);
  const patch = fx.caseCalls.find(([m]) => m === 'PATCH')[2];
  assert.deepEqual([patch.status, patch.version, patch.fields.send_method], ['sent', 3, 'E-Mail']);
  assert.match(patch.fields.sent_on, /^\d{4}-\d{2}-\d{2}$/);
});

test('Vorgang steht noch auf „Zur Freigabe“: erst Freigegeben, dann Versendet', async () => {
  const s = await ready({ case_ref: 'V000001' });
  await run([s]);
  fx.caseCalls.length = 0; fx.caseAt = { status: 'approval', version: 2 };
  try {
    assert.equal((await web(`/api/shipments/${s.number}/case/sent`, 'POST', {})).status, 200);
    assert.deepEqual(fx.caseAt, { status: 'sent', version: 4 });
    assert.deepEqual(fx.caseCalls.filter(([m]) => m === 'PATCH').map(([, , b]) => b.status), ['approved', 'sent']);
    assert.equal((await web(`/api/shipments/${s.number}/case`)).data.can_mark, false);
  } finally { fx.caseAt = null; }
});

test('DMS nicht erreichbar: Versand gilt, „Archivierung offen“, wird nachgeholt', async () => {
  fx.dmsDown = true;
  const s = await ready();
  await run([s]);
  let now = await get(s);
  assert.deepEqual([now.status, now.archive_state], ['Versendet', 'open']);
  assert.match(now.archive_error, /DMS/);
  fx.dmsDown = false;
  await archive.catchUp();
  now = await get(s);
  assert.deepEqual([now.archive_state, now.archive_error, fx.dms.length], ['done', '', 2]);
  await archive.catchUp();
  assert.equal(fx.dms.length, 2);
});

test('Dokument aus dem DMS wird nur verknüpft; Zustellung gibt eine neue Fassung des Nachweises', async () => {
  const s = await review(await make({ amount_cents: 40000, recipients: [{ contact: 'C000001', email: '' }, ], attachments: [{ document: 'D000042' }] }));
  assert.equal(s.recipients[0].street, 'Musterstraße 3a', 'filled from the contact');
  await web(`/api/shipments/${s.number}`, 'PATCH', { version: s.version, email_on: false });
  await run([(await get(s))]);
  assert.equal(fx.dms.length, 1, 'only the proof');
  assert.equal((await get(s)).attachments[0].document_ref, 'D000042');
  fx.job = { status: 'done', letters: [{ tracking: 'RR9', trackingStatus: 'zugestellt' }] };
  await require('../lib/jobs').tick();
  assert.equal(fx.dms.length, 2);
  assert.match(fx.dms[1].title, /Zustellung/);
});

test('Der Nachweis nennt Wege, Zeit, Anschrift, Text, Prüfsumme, Nummern und Preis', async () => {
  const s = await ready({ amount_cents: 40000, body: 'Zeile eins\nZeile zwei Łódź' });
  await web('/api/settings', 'PUT', { sender: 'Familie Muster, Musterstadt' });
  await run([s]);
  const all = shipments.load(s.number);
  const text = proof.lines(all, 'Familie Muster').map((l) => l[0]).join('\n');
  for (const part of ['Familie Muster', 'erika@beispiel.de', 'Musterstraße 3a, 12345 Musterstadt', 'Zeile zwei', all.attachments[0].sha256, 'Auftragsnummer', 'Preis: 3,31\u00a0€', 'Einschreiben Einwurf']) assert.ok(text.includes(part), part);
  assert.ok((await proof.build(all, 'x')).length > 500, 'characters outside the font do not break the PDF');
});
