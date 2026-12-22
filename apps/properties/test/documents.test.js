'use strict';
/** Documents from templates: values of the tenancy, only missing ones are asked for, the tenant folder, nothing without a template. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./letter-fixtures');
const { startApp } = require('./helpers');
const { make, flat, me, closeDb } = require('./review-helpers');
const gateway = require('../lib/gateway');
const documents = require('../lib/documents');
const { valuesOf, LABELS } = require('../lib/document-values');

let others; let app; let f; const calls = []; let folder = null; let folders = 1;
const FIELDS = ['Mieter_Name', 'Kaltmiete', 'Auszug_am'];
const list = (rows) => `${rows.length} Datei(en):\n⚠ Hinweis\n\n${rows.map(([name, id, type]) => `• ${name}\n  id: ${id}\n  application/vnd.google-apps.${type} — 2026-12-22`).join('\n\n')}`;
before(async () => {
  others = await fx.startOthers(); app = await startApp(); f = flat();
  make('property_role', { property: f.property, role: 'owner', contact_ref: 'C000009', contact_label: 'Max Vermieter' });
  gateway.setRpc(async (_email, _method, { name, arguments: a }) => {
    calls.push([name, a]);
    const out = (v) => ({ content: [{ text: typeof v === 'string' ? v : JSON.stringify(v) }] });
    if (name === 'google_drive_search') {
      if (a.query.startsWith("name = '03_Vorlagen'")) return out(list(Array.from({ length: folders }, (_, i) => ['03_Vorlagen', `ordner${i || ''}`, 'folder'])));
      if (a.query.includes('Erstellte Dokumente')) return out(list([['Erstellte Dokumente', 'entwuerfe', 'folder']]));
      return out(list([['Brief Kündigungsbestätigung', 't1', 'document'], ['Mietvertrag Zimmer', 't2', 'document'], ['# Anleitung', 't0', 'document']]));
    }
    if (name === 'google_docs_templateFields') return out({ title: 'x', fields: FIELDS });
    if (name === 'google_drive_filing_target') return out(folder || { problem: 'nicht gefunden', code: 'not_found' });
    const missing = FIELDS.filter((n) => a.values[n] === undefined);
    if (missing.length) return { isError: true, content: [{ text: `Nicht erstellt, es fehlen Werte: ${missing.join(', ')}` }] };
    return out({ id: 'neu', name: a.name, link: 'https://docs/neu', filled: 3 });
  });
});
after(async () => { gateway.setRpc(null); await app.close(); await others.close(); closeDb(); });

test('values of a tenancy: written as people read them, unknown ones are left out', async () => {
  const { values } = await valuesOf(f.agreement, me);
  assert.equal(values.Mieter_Name, 'Erika Mustermann'); assert.equal(values.Mieter_Anrede, 'Sehr geehrte Frau Mustermann,');
  assert.match(values.Mieter_Anschrift, /^Erika Mustermann\nMusterstraße \d+\n10115 Berlin$/);
  assert.deepEqual([values.Kaltmiete, values.Betriebskosten, values.Gesamtmiete, values.Beginn], ['700,00 €', '100,00 €', '800,00 €', '01.01.2020']);
  assert.equal(values.Vermieter_Absender, 'Max Vermieter · Beispielweg 7 · 14057 Berlin'); assert.equal(values.Vermieter_Stadt, 'Berlin');
  for (const n of ['Ende', 'Kaution', 'Mietkonto_IBAN']) assert.ok(!(n in values), n);
  assert.deepEqual(Object.keys(values).filter((n) => !LABELS[n]), [], 'every value is explained');
});

test('not living there (yet): the address of the contact, never the flat', async () => {
  const next = flat({ start: '2090-01-01' });
  assert.equal((await valuesOf(next.agreement, me)).values.Mieter_Strasse, 'Musterstraße 3a');
  const gone = flat({ start: '2019-01-01', end: '2020-12-31' });
  assert.equal((await valuesOf(gone.agreement, me)).values.Mieter_Strasse, 'Musterstraße 3a');
});

test('the blank letter: sender and recipient are landlord and tenant; proposals are marked, the first year is computed', async () => {
  const { values } = await valuesOf(f.agreement, me);
  assert.deepEqual([values.Absender_Name, values.Empfaenger_Name, values.Anrede, values.Mindestlaufzeit_Ende], ['Max Vermieter', 'Erika Mustermann', 'Sehr geehrte Frau Mustermann,', '31.12.2020']);
  FIELDS.push('Anzahl_Balkon');
  const r = await documents.fields(f.agreement, { template: 't1' }, me); FIELDS.pop();
  assert.deepEqual(r.fields.at(-1), { name: 'Anzahl_Balkon', label: '', value: '-', proposed: true });
});

test('templates and fields: notes are no templates, open fields are empty', async () => {
  assert.deepEqual((await documents.templates(me)).items.map((t) => t.name), ['Brief Kündigungsbestätigung', 'Mietvertrag Zimmer']);
  const r = await documents.fields(f.agreement, { template: 'kündigungs' }, me);
  assert.deepEqual(r.fields.map((x) => [x.name, x.value]), [['Mieter_Name', 'Erika Mustermann'], ['Kaltmiete', '700,00 €'], ['Auszug_am', '']]);
  await assert.rejects(documents.fields(f.agreement, { template: 'Pachtvertrag' }, me), /gibt es nicht. Vorhanden: Brief/);
});

test('create: names what is missing, typed values win, tenant folder or drafts, letters go into the window', async () => {
  await assert.rejects(documents.create(f.agreement, { template: 't1' }, me), (e) => e.status === 409 && e.code === 'missing' && e.fields.join() === 'Auszug_am');
  const out = await documents.create(f.agreement, { template: 't1', values: { Auszug_am: '31.01.2027', Kaltmiete: '710,00 €' } }, me);
  assert.equal(out.link, 'https://docs/neu'); assert.match(out.name, /^\d{6}_Brief Kündigungsbestätigung_Erika Mustermann$/); assert.match(out.folder, /Erstellte Dokumente/);
  const [, sent] = calls.at(-1);
  assert.deepEqual([sent.values.Kaltmiete, sent.letter, sent.parentId], ['710,00 €', true, 'entwuerfe']);
  // a letter waits in BH Versand at once
  assert.equal(out.shipment, 'VS-0077');
  const handed = fx.state.letters.at(-1);
  assert.deepEqual([handed.document_id, handed.recipients[0].name, handed.recipients[0].zip, handed.context, handed.external_key], ['neu', 'Erika Mustermann', '10115', f.agreement, 'document:neu']);
  fx.state.dispatchDown = true;
  const alone = await documents.create(f.agreement, { template: 't1', values: { Auszug_am: '31.01.2027' } }, me);
  assert.ok(alone.link && !alone.shipment); assert.match(alone.dispatch_problem, /noch nicht in BH Versand/); fx.state.dispatchDown = false;
  folder = { id: 'mieterordner', path: '06_Vermietung/200101_Mustermann, Erika' };
  await documents.create(f.agreement, { template: 'Mietvertrag Zimmer', values: { Auszug_am: '-' } }, me);
  assert.deepEqual([calls.at(-1)[1].parentId, calls.at(-1)[1].letter], ['mieterordner', false]);
  assert.equal(fx.state.letters.length, 2, 'a contract does not go to BH Versand');
  await assert.rejects(documents.create(f.agreement, { template: 't1', values: { x: {} } }, me), /je Platzhalter ein Text/);
});

test('the folder missing or there twice is said, never guessed', async () => {
  folders = 0; await assert.rejects(documents.templates(me), /fehlt in Google Drive/);
  folders = 2; await assert.rejects(documents.templates(me), /mehrmals/); folders = 1;
});
