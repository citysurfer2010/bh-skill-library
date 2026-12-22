'use strict';
/** Letters written in BH Versand: from the typed text to the Doc, the PDF and the shipment; changes replace both. Nothing real. */
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { fx, setup, teardown, web, app, sent, reset } = require('./fixture');

before(setup); after(teardown); beforeEach(reset);
const INPUT = { recipient: { contact: 'C000001' }, sender: { contact: 'C000002' }, subject: 'Schlüsselübergabe', text: 'Erster Absatz\nzweite Zeile\n\nZweiter Absatz', email_on: true, post_on: true };
const write = async (over = {}) => { const r = await web('/api/letters', 'POST', { ...INPUT, ...over }); assert.equal(r.status, 201, JSON.stringify(r.data)); return r.data; };

test('a typed text becomes our blank letter and a shipment by e-mail and post', async () => {
  const s = await write();
  const [doc] = fx.docs;
  assert.equal(doc.templateId, 'blank-1'); assert.equal(doc.parentId, 'folder-2'); assert.equal(doc.letter, true);
  assert.match(doc.name, /^\d{6}_Brief_Erika Mustermann_Schlüsselübergabe$/);
  const { Datum, ...values } = doc.values;
  assert.match(Datum, /^\d\d\.\d\d\.\d{4}$/);
  assert.deepEqual(values, { Empfaenger_Name: 'Erika Mustermann', Empfaenger_Strasse: 'Musterstraße 3a', Empfaenger_Ort: '12345 Musterstadt', Absender_Name: 'Max Muster', Absender_Strasse: 'Beispielweg 1', Absender_Ort: '12345 Musterstadt',
    Absender_Stadt: 'Musterstadt', Betreff: 'Schlüsselübergabe', Anrede: 'Sehr geehrte Frau Mustermann,', Text: 'Erster Absatz\u000bzweite Zeile\nZweiter Absatz' });
  assert.deepEqual([s.kind, s.title, s.email_on, s.post_on, s.recipients[0].contact], ['Brief', 'Schlüsselübergabe', true, true, 'C000001']);
  assert.equal(s.attachments[0].name, 'Schlüsselübergabe.pdf');
  assert.match(s.body, /^Sehr geehrte Frau Mustermann,\n\nanbei erhalten Sie unser Schreiben „Schlüsselübergabe“[\s\S]*Max Muster$/);
  assert.equal(s.reviewed, null, 'a draft'); assert.equal(sent('google_gmail_send').length + sent('letterxpress_send_letter').length, 0);
});

test('the changed text replaces Doc and PDF; the message follows as long as nobody touched it', async () => {
  const s = await write();
  const first = fx.docs[0].id; const file = s.attachments[0].id;
  const r = await web(`/api/letters/${s.number}`, 'PATCH', { version: s.version, subject: 'Neuer Termin', text: 'Anders' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(fx.trashed, [first]);
  assert.equal(fx.docs[1].values.Text, 'Anders'); assert.equal(fx.docs[1].values.Empfaenger_Name, 'Erika Mustermann', 'the recipient stays');
  assert.notEqual(r.data.attachments[0].id, file); assert.equal(r.data.letter.doc, fx.docs[1].id);
  assert.match(r.data.body, /„Neuer Termin“/); assert.equal(r.data.title, 'Neuer Termin');
  const own = await web(`/api/shipments/${s.number}`, 'PATCH', { version: r.data.version, body: 'Eigener Text' });
  const again = await web(`/api/letters/${s.number}`, 'PATCH', { version: own.data.version, text: 'Noch einmal' });
  assert.equal(again.data.body, 'Eigener Text');
});

test('an old version or a failure leaves the letter as it was and no stray Doc', async () => {
  const s = await write();
  assert.equal((await web(`/api/letters/${s.number}`, 'PATCH', { version: s.version - 1, text: 'x' })).status, 409);
  assert.equal(fx.docs.length, 1, 'refused before a Doc is made');
  fx.fail.google_drive_pdfBytes = new Error('weg');
  assert.equal((await web(`/api/letters/${s.number}`, 'PATCH', { version: s.version, text: 'x' })).status, 502);
  assert.deepEqual(fx.trashed, [fx.docs[1].id]);
  assert.equal((await web('/api/letters', 'POST', INPUT)).status, 502);
  assert.deepEqual(fx.trashed, [fx.docs[1].id, fx.docs[2].id]);
});

test('missing details are named before anything is made', async () => {
  for (const [over, text] of [[{ text: ' ' }, /Text des Briefs/], [{ subject: '' }, /Betreff/], [{ recipient: {} }, /Empfänger/], [{ sender: { name: 'Max' } }, /Absender/],
    [{ recipient: { name: 'Max' }, email_on: false }, /Post fehlt die Anschrift/], [{ recipient: { contact: 'C000002' } }, /E-Mail-Adresse/]]) {
    const r = await web('/api/letters', 'POST', { ...INPUT, ...over });
    assert.equal(r.status, 400, JSON.stringify(over)); assert.match(r.data.error, text);
  }
  assert.equal(fx.docs.length, 0);
  fx.noTemplate = true;
  const r = await web('/api/letters', 'POST', INPUT);
  assert.equal(r.status, 409); assert.match(r.data.error, /Vorlage „Brief Blanko“ fehlt/);
});

test('changed by hand in Google: the PDF is taken anew, and the form says that this would be lost', async () => {
  const s = await write();
  const r = await web(`/api/letters/${s.number}/refresh`, 'POST', { version: s.version });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.letter.edited, true); assert.equal(r.data.letter.doc, s.letter.doc); assert.notEqual(r.data.attachments[0].id, s.attachments[0].id);
  assert.equal(fx.trashed.length, 0);
});

test('a Doc of BH Immobilien becomes a shipment once; its text is changed in Google only', async () => {
  const body = { document_id: 'doc-from-template-0001', link: 'https://docs.google.com/document/d/x/edit', title: 'Kündigungsbestätigung', recipients: [{ contact: 'C000001' }], external_key: 'doc:1' };
  const a = await app('/letters/document', 'POST', body);
  assert.equal(a.data.letter.link, body.link); assert.equal(a.data.attachments.length, 1);
  assert.equal((await app('/letters/document', 'POST', body)).data.number, a.data.number);
  assert.equal((await web(`/api/letters/${a.data.number}`, 'PATCH', { version: a.data.version, text: 'x' })).status, 409);
});

test('who can write and receive: the address book, the sender used before', async () => {
  await write();
  const r = await web('/api/letter-options');
  assert.equal(r.data.contacts[0].salutation, 'Sehr geehrte Frau Mustermann,');
  assert.ok(r.data.senders.includes('C000002'));
});
