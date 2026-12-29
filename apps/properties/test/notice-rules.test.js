'use strict';
/** „Kündigung erfassen“, the rules found in review: recorded again, the former tenant, fixed term, wording, confirmed, letters. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fake, add, api, tenancy, paper, versionOf, input } = require('./notice-app');

const caseOf = (number) => fake.cases.find((c) => c.number === number);
const post = async (ref, more) => (await api(`/api/agreements/${ref}/notice`, 'POST', await input(ref, more))).data;
const takeBack = async (ref) => (await api(`/api/agreements/${ref}/notice/withdraw`, 'POST', { version: await versionOf(ref), reason: 'Mieter bleibt' })).data;

test('B1: zurückgenommen und neu erfasst: neuer Entwurf und Aktion, neue Titel und Termine, alter Entwurf genannt', async () => {
  const ref = await tenancy('b-1');
  const first = await post(ref);
  const back = await takeBack(ref);
  assert.match(back.obsolete.join(' '), /Gmail-Entwurf.*31\.03\.2027.*löschen/);
  const drafts = fake.drafts.length;
  const next = await post(ref, { end_on: '2027-04-30' });
  assert.deepEqual([next.complete, fake.drafts.length], [true, drafts + 1], JSON.stringify(next.steps));
  assert.match(next.obsolete.join(' '), /31\.03\.2027/);
  assert.deepEqual(next.cases.map((c) => c.number), first.cases.map((c) => c.number));
  const [notice, handover, rental] = next.cases.map((c) => caseOf(c.number));
  assert.deepEqual(notice.tasks.filter((t) => t.kind === 'mail' && !t.done_at).map((t) => t.draft_id), [`r${drafts + 1}`]);
  assert.match(handover.title, /30\.04\.2027/);
  assert.deepEqual([handover.due_on, handover.remind_on, notice.fields.requested_end], ['2027-04-30', '2027-03-19', '2027-04-30']);
  assert.match(rental.title, /01\.05\.2027/);
});

test('B2: der offene Vorgang des Vormieters bleibt unberührt; der Dialog nennt Gefundenes', async () => {
  const ref = await tenancy('b-2');
  const link = [{ kind: 'unit', ref: 'b-2' }];
  const old = add({ type: 'handover', title: 'Wohnungsabnahme Max Vormieter', links: link, created_at: '2019-05-01T10:00:00Z' });
  const older = add({ type: 'termination', title: 'Kündigung Erika Mustermann', links: link, created_at: '2019-05-01T10:00:00Z' });
  const mine = add({ type: 'rental', title: 'Neuvermietung', links: [...link, { kind: 'contact', ref: 'C000001' }] });
  const d = (await api(`/api/agreements/${ref}/notice`)).data;
  assert.match(d.plan.join(' '), new RegExp(`Weiterverwendet: ${mine.number} „Neuvermietung“`));
  const out = await post(ref);
  assert.equal(out.cases[2].number, mine.number);
  assert.ok(!out.cases.some((c) => [old.number, older.number].includes(c.number)));
  assert.deepEqual([old.fields, older.fields, old.due_on], [{}, {}, undefined]);
});

test('S1: höchstens das vereinbarte Ende; Hinweis bei späterer Eingabe; Rücknahme stellt es wieder her', async () => {
  const ref = await tenancy('s-1', { end_on: '2027-02-28' });
  const url = `/api/agreements/${ref}/notice`;
  assert.equal((await api(url)).data.values.end_on, '2027-02-28');
  assert.match((await api(`${url}?end_on=2027-03-31`)).data.hints.map((h) => h.text).join(' '), /nach dem vereinbarten Ende.*28\.02\.2027/);
  await post(ref);
  assert.equal((await api(`${url}?state=1`)).data.restore_end, '2027-02-28');
  assert.equal((await takeBack(ref)).end_on, '2027-02-28');
});

test('K4: von Hand entfernt ist die alte Erfassung nicht mehr aktiv; ohne sie kommt die Befristung aus dem Verlauf', async () => {
  const ref = await tenancy('k-41', { end_on: '2028-12-31' });
  await post(ref);
  const patch = async (body) => api(`/api/records/agreement/${ref}`, 'PATCH', { version: await versionOf(ref), ...body });
  await new Promise((r) => setTimeout(r, 5));
  await patch({ terminated_on: '', terminated_by: '', end_on: '2028-12-31' });
  await patch({ terminated_on: '2027-02-01', terminated_by: 'tenant', end_on: '2027-04-30' });
  const state = (await api(`/api/agreements/${ref}/notice?state=1`)).data;
  assert.deepEqual([state.recorded, state.restore_end], [false, '2028-12-31']);
  assert.equal((await takeBack(ref)).end_on, '2028-12-31');
});

test('S3: per E-Mail nur Eingang mit Bitte um den Brief; vor der Frist ausdrücklich einvernehmlich', async () => {
  const ref = await tenancy('s-3');
  fake.documents.push(paper('D000031', 's-3'));
  await post(ref, { document_ref: 'D000031', end_on: '2027-02-28' });
  assert.match(fake.drafts.at(-1).subject, /^Eingang Ihrer Kündigung/);
  assert.match(fake.drafts.at(-1).body, /unterschriebenen Brief nach.*einvernehmliches.*28\.02\.2027/s);
  assert.doesNotMatch(fake.drafts.at(-1).body, /endet am/);
  const en = await tenancy('s-31');
  await post(en, { language: 'en', end_on: '2027-02-28' });
  assert.match(fake.drafts.at(-1).body, /by mutual agreement/);
});

test('S4: das Ergebnis sagt, dass der Entwurf noch nicht gesendet ist, mit Vorgangsnummer', async () => {
  const out = await post(await tenancy('s-4'));
  const mail = out.steps.find((s) => s.key === 'mail');
  assert.deepEqual([mail.state, mail.number], ['Entwurf liegt bereit, noch nicht gesendet', out.cases[0].number]);
});

test('S5: schon bestätigt: kein neuer Entwurf', async () => {
  const ref = await tenancy('s-5');
  const known = add({ type: 'termination', title: 'Kündigung Erika Mustermann', fields: { confirmed_on: '2026-12-20' }, links: [{ kind: 'unit', ref: 's-5' }] });
  const drafts = fake.drafts.length;
  const out = await post(ref);
  assert.deepEqual([out.complete, fake.drafts.length, out.steps.at(-1).state], [true, drafts, 'Schon bestätigt am 20.12.2026']);
  assert.ok(!known.tasks.some((t) => t.kind === 'mail'));
});

test('S5: ein anderes Ende als das bestätigte bekommt einen neuen Entwurf', async () => {
  const ref = await tenancy('s-5b');
  add({ type: 'termination', title: 'Kündigung Erika Mustermann', fields: { confirmed_on: '2026-12-20', lease_end: '2027-02-28' }, links: [{ kind: 'unit', ref: 's-5b' }] });
  const drafts = fake.drafts.length;
  const out = await post(ref);
  assert.deepEqual([out.complete, fake.drafts.length], [true, drafts + 1]);
});

test('S6: ein Dokument ohne Bezug zu den Mietern wird nur angeboten', async () => {
  const ref = await tenancy('s-6');
  fake.documents.push(paper('D000061', 's-6', { sender_name: 'Max Vormieter' }));
  const d = (await api(`/api/agreements/${ref}/notice`)).data;
  assert.equal(d.values.document_ref, '');
  assert.match(d.hints.map((h) => h.text).join(' '), /D000061.*Max Vormieter.*02\.12\.2026.*ohne erkennbaren Bezug/);
  const chosen = (await api(`/api/agreements/${ref}/notice?document_ref=D000061`)).data;
  assert.equal(chosen.document_note, 'Absender: Max Vormieter, vom 02.12.2026');
});

test('Eigener Scan per E-Mail ist ein Brief; der Tag der Ablage gilt nicht still als Zugang', async () => {
  const ref = await tenancy('k-scan');
  fake.documents.push(paper('D000077', 'k-scan', { own_scan: true }));
  const text = (d) => d.hints.map((h) => h.text).join(' ');
  const first = (await api(`/api/agreements/${ref}/notice`)).data;
  assert.equal(first.values.document_ref, 'D000077');
  assert.doesNotMatch(text(first), /§ 568/);
  assert.match(text(first), /tatsächlichen Zugang prüfen/);
  assert.doesNotMatch(text((await api(`/api/agreements/${ref}/notice?received_on=2026-12-03`)).data), /tatsächlichen Zugang/);
});

test('Sofort zurückgenommen und neu erfasst: das alte Ende wird nicht zur Befristung', async () => {
  const ref = await tenancy('k-fast');
  await post(ref);
  await new Promise((r) => setTimeout(r, 1100)); // only what follows happens within one second
  await takeBack(ref);
  await post(ref);
  const back = await takeBack(ref);
  assert.deepEqual([back.terminated_on, back.end_on], [null, null]);
});
