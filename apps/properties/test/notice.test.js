'use strict';
/** „Kündigung erfassen“: statutory end, one step into tenancy, cases and draft; a second try finishes, taking back deletes nothing. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fake, add, api, call, tenancy, paper, input } = require('./notice-app');
const { statutoryEnd } = require('../lib/notice-dates');

test('nächster gesetzlicher Termin: dritter Werktag, Samstag, Fristen des Vermieters', () => {
  const tenant = (received) => statutoryEnd({ by: 'tenant', received });
  assert.equal(tenant('2027-01-05'), '2027-03-31', '1.1. Feiertag, Samstag zählt: dritter Werktag ist der 5.1.');
  assert.equal(tenant('2027-01-06'), '2027-04-30');
  assert.equal(tenant('2027-07-05'), '2027-09-30', 'ein Samstag als dritter Tag verschiebt auf Montag');
  assert.equal(tenant('2027-07-06'), '2027-10-31');
  const landlord = (since) => statutoryEnd({ by: 'landlord', received: '2027-01-04', since });
  assert.deepEqual([landlord('2023-01-01'), landlord('2022-01-04'), landlord('2019-01-04')], ['2027-03-31', '2027-06-30', '2027-09-30']);
});

test('Vorschlag aus dem DMS, Hinweise statt Sperren', async () => {
  const ref = await tenancy('k-1', { notice_excluded_until: '2027-12-31' });
  fake.documents.push(paper('D000001', 'k-1'), paper('D000002', 'k-1', { doc_date: '2019-05-01' }), paper('D000003', 'k-1', { doc_type: 'other', doc_date: '2026-12-10' }));
  const d = (await api(`/api/agreements/${ref}/notice`)).data;
  assert.deepEqual([d.values.document_ref, d.values.received_on, d.values.letter_on, d.values.end_on], ['D000001', '2026-12-04', '2026-12-02', '2027-03-31']);
  const text = (x) => x.hints.map((h) => h.text).join(' ');
  assert.match(text(d), /§ 568 BGB/);
  assert.match(text(d), /Kündigungsausschluss bis 31\.12\.2027/);
  assert.match(d.plan.join(' '), /E-Mail-Entwurf an erika@beispiel\.de/);
  const early = (await api(`/api/agreements/${ref}/notice?terminated_by=landlord&end_on=2027-02-28&document_ref=`)).data;
  assert.match(text(early), /vor der gesetzlichen Frist.*einvernehmlich/);
  assert.match(text(early), /anwaltlich prüfen/);
  assert.equal(early.values.document_ref, '');
});

test('ein Schritt: Mietverhältnis, drei Vorgänge, Entwurf; offener Vorgang wird weiterverwendet; nichts doppelt', async () => {
  const ref = await tenancy('k-2');
  fake.documents.push(paper('D000010', 'k-2'));
  const known = add({ type: 'termination', title: 'Kündigung Erika Mustermann', links: [{ kind: 'unit', ref: 'k-2' }] });
  const drafts = fake.drafts.length;
  const body = await input(ref, { letter_on: '2027-01-02', document_ref: 'D000010' });
  const out = (await api(`/api/agreements/${ref}/notice`, 'POST', body)).data;
  assert.equal(out.complete, true, JSON.stringify(out.steps));
  assert.equal(out.cases[0].number, known.number);
  assert.deepEqual([known.title, known.tasks.some((x) => x.title === 'Kaution abrechnen')], ['Kündigung Erika Mustermann', true], 'von Hand gepflegt bleibt, die Kaution kommt dazu');
  const [notice, handover, rental] = out.cases.map((c) => fake.cases.find((x) => x.number === c.number));
  assert.deepEqual([notice.fields.terminated_by, notice.fields.tenant.ref, notice.fields.requested_end, notice.fields.form], ['Mieter', 'C000001', '2027-03-31', 'E-Mail']);
  assert.deepEqual([handover.fields.direction, handover.due_on, handover.remind_on, handover.tasks.length, handover.assignee_kind], ['Auszug', '2027-03-31', '2027-02-17', 3, 'me']);
  assert.match(rental.title, /^Neuvermietung ab 01\.04\.2027/);
  assert.deepEqual(rental.skip_steps.slice(0, 2), ['Kündigung bestätigen', 'Übergabe mit Protokoll']);
  assert.deepEqual(rental.links.map((l) => l.kind), ['unit', 'contact', 'document', 'case', 'case']);
  assert.equal(fake.drafts.length, drafts + 1);
  const draft = fake.drafts.at(-1);
  assert.equal(draft.to, 'erika@beispiel.de');
  assert.match(draft.subject, new RegExp(`\\[${known.number}\\]$`));
  assert.match(draft.body, /Sehr geehrte Frau Mustermann.*31\.03\.2027/s);
  const mail = notice.tasks.find((x) => x.kind === 'mail');
  assert.equal(mail.draft_id, `r${drafts + 1}`);
  const a = (await api(`/api/records/agreement/${ref}`)).data;
  assert.deepEqual([a.terminated_on, a.terminated_by, a.end_on, a.status_label], ['2027-01-04', 'tenant', '2027-03-31', 'Gekündigt']);
  const count = fake.cases.length;
  const again = (await api(`/api/agreements/${ref}/notice`, 'POST', {})).data;
  assert.deepEqual([again.complete, fake.cases.length, fake.drafts.length, handover.tasks.length], [true, count, drafts + 1, 3]);
  assert.equal((await api(`/api/agreements/${ref}/notice`, 'POST', { end_on: '2027-04-30' })).status, 409);
  assert.equal((await api(`/api/agreements/${ref}/notice`)).data.values.document_ref, '', 'verwendet: nicht noch einmal vorgeschlagen');
});

test('Teilfehler verliert den Mietvertrag nicht; der zweite Versuch setzt fort', async () => {
  const ref = await tenancy('k-3');
  fake.fail = '"type":"handover"';
  const out = (await api(`/api/agreements/${ref}/notice`, 'POST', await input(ref, { language: 'en' }))).data;
  assert.equal(out.complete, false);
  assert.deepEqual(out.steps.map((s) => [s.key, s.ok]), [['agreement', true], ['termination', true], ['handover', false], ['rental', true], ['mail', true]]);
  assert.equal((await api(`/api/records/agreement/${ref}`)).data.end_on, '2027-03-31');
  assert.match(fake.drafts.at(-1).body, /Dear Erika Mustermann/);
  const [count, drafts] = [fake.cases.length, fake.drafts.length];
  fake.fail = '';
  const again = (await api(`/api/agreements/${ref}/notice`, 'POST', {})).data;
  assert.deepEqual([again.complete, fake.cases.length, fake.drafts.length], [true, count + 1, drafts]);
});

test('ohne E-Mail-Adresse ein Brief; Vermieterkündigung ohne Entwurf', async () => {
  fake.email = '';
  const drafts = fake.drafts.length;
  const ref = await tenancy('k-4');
  const out = (await api(`/api/agreements/${ref}/notice`, 'POST', await input(ref))).data;
  assert.equal(fake.cases.find((c) => c.number === out.cases[0].number).tasks[0].title, 'Bestätigung per Brief schicken');
  fake.email = 'erika@beispiel.de';
  const other = await tenancy('k-5');
  const own = (await api(`/api/agreements/${other}/notice`, 'POST', await input(other, { terminated_by: 'landlord', end_on: '2027-09-30' }))).data;
  assert.match(fake.cases.find((c) => c.number === own.cases[0].number).tasks[0].title, /anwaltlich/);
  assert.equal(fake.drafts.length, drafts);
});

test('veraltete Fassung und fehlende Angaben ändern nichts', async () => {
  const ref = await tenancy('k-6');
  const count = fake.cases.length;
  assert.equal((await api(`/api/agreements/${ref}/notice`, 'POST', await input(ref, { version: 99 }))).status, 409);
  assert.equal((await api(`/api/agreements/${ref}/notice`, 'POST', await input(ref, { end_on: '' }))).data.field, 'end_on');
  assert.equal((await api(`/api/agreements/${ref}/notice`, 'POST', await input(ref, { end_on: '2019-01-31' }))).status, 400);
  assert.deepEqual([(await api(`/api/records/agreement/${ref}`)).data.terminated_on, fake.cases.length], [null, count]);
});

test('zurücknehmen: Grund, Felder leer, Notiz in den Vorgängen, nichts gelöscht; nur im Browser', async () => {
  const ref = await tenancy('k-7');
  const out = (await api(`/api/agreements/${ref}/notice`, 'POST', await input(ref))).data;
  const count = fake.cases.length;
  const url = `/api/agreements/${ref}/notice/withdraw`;
  assert.equal((await api(url, 'POST', { version: out.version })).status, 400);
  const tool = await call(`/api/external/agreements/${ref}/notice/withdraw`, { method: 'POST', body: { reason: 'x' }, headers: { 'x-act-as-secret': 'geheim-'.padEnd(48, 'x'), 'x-act-as-email': 'erika@beispiel.de', 'x-act-as-role': 'admin' } });
  assert.equal(tool.status, 404);
  const back = (await api(url, 'POST', { version: out.version, reason: 'Mieter bleibt' })).data;
  assert.deepEqual([back.terminated_on, back.end_on, back.recorded, back.problems], [null, null, false, []]);
  assert.equal(fake.cases.length, count);
  const notice = fake.cases.find((c) => c.number === out.cases[0].number);
  assert.match(notice.comments[0], /zurückgenommen.*Mieter bleibt/);
  assert.equal(notice.tasks[0].done_at, 'now');
  const next = (await api(`/api/agreements/${ref}/notice`, 'POST', await input(ref))).data;
  assert.deepEqual([next.complete, next.cases.map((c) => c.number)], [true, out.cases.map((c) => c.number)]);
});
