'use strict';
/**
 * Regression 21.12.2026, first real run: right documents landed under „Zu prüfen“, and there was no way to read them again. Data made up
 * (Musterstraße 1, Erika Mustermann).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const fx = require('./dms-fixture');
const { ME, post: mailIn, attach, answers } = require('./dms-mail-helpers');
const split = require('../lib/split');
const headlines = require('../lib/headlines');
const retry = require('../lib/retry');
const extract = require('../lib/extract');
const documents = require('../lib/documents');
const { conflicts } = require('../lib/unit-conflict');
const { textOf } = require('../lib/read-text');
const { title } = require('../lib/title');
const { getDb } = require('../lib/db');

const { drive, calls, seen, json } = fx;
before(async () => { await fx.setup(); await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001' } }); });
after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];

const base = { category: 'immobilien', doc_type: 'heating_costs', sender: 'Muster Messdienst', date: '2026-11-20', units: ['Musterstraße 1, Wohnung 10'], period_from: '2025-01-01', period_to: '2025-12-31' };
let size = 220;
async function scan(id, texts, answer) {
  const d = await PDFDocument.create(); for (let i = 0; i < texts.length; i++) d.addPage([size += 1, 200]);
  drive[id] = { name: `${id}.pdf`, parent: 'INBOX00001', pdf: Buffer.from(await d.save()), text: texts.map((t, i) => `Seite ${i + 1}:\n${t}`).join('\n\n') };
  fx.ANSWERS[id] = { ...base, ...answer };
  fx.ANSWERS[`${id}a`] = { ...base }; // what an extract „Text von <id>a“ says
  await json('/api/watch/run', { method: 'POST' });
  return docOf(id);
}
const docOf = (driveId) => json(`/api/documents/${getDb().prepare('SELECT number FROM documents WHERE drive_id = ?').get(driveId).number}`);
const rowCount = () => getDb().prepare('SELECT COUNT(*) AS n FROM documents').get().n;
const again = async (d) => { const started = await json(`/api/documents/${d.number}/retry`, { method: 'POST' }); assert.equal(started.retrying, true); await retry.settled(ME); return json(`/api/documents/${d.number}`); };

test('1: several texts for the linked flat keep it sure; only another street, house or flat number speaks against it', async () => {
  const flat = 'Musterstraße 54, WE 7';
  for (const t of ['WEG Musterstraße 54', 'Wohnung 07', 'WE 0007', 'Musterstr. 54, 1. OG Mitte', 'Gebäude 15', '111001 WE 13', '0013/0', '1. OG Mitte', 'Wohnung Nr. 7, Stellplatz 4', 'Musterstraße 54-56', 'Liegenschaft 4711, Nutzer 3']) assert.equal(conflicts(t, flat), false, t);
  for (const t of ['Wohnung 08', 'WE 13', 'Musterstraße 56', 'Musterstraße 56, WE 7', 'Beispielweg 54', 'Beispielweg', 'Anderswo 3', 'Am Hof 2']) assert.equal(conflicts(t, flat), true, t);
  const sure = await scan('u1', ['Text von u1'], { units: ['Musterstraße 1, Wohnung 10', 'Wohnung 010', '1. OG Mitte', 'Gebäude 15', '111001 WE 13', '0013/0'] });
  assert.deepEqual([sure.status, sure.uncertain.includes('unit')], ['filed', false]);
  const other = await scan('u2', ['Text von u2'], { units: ['Musterstraße 1, Wohnung 10', 'Wohnung 11'] });
  assert.deepEqual([other.status, other.problem], ['review', 'Wohnung fehlt oder ist nicht eindeutig']);
});

test('2: the metering service\'s „Einzelabrechnung Energie- und Betriebskosten“ is the heating statement, on every page', () => {
  const line = 'Einzelabrechnung Energie- und Betriebskosten';
  assert.deepEqual(headlines.onPage(line).map((h) => h.kind), ['heating']);
  assert.deepEqual(headlines.others([{ page: 1, text: `Heizkostenabrechnung 2025\n${line}` }, { page: 3, text: `${line}   Seite II` }]), []);
  assert.deepEqual(headlines.onPage('Hausgeld-Einzelabrechnung 2025').map((h) => h.kind), ['hoa']);
  assert.deepEqual(headlines.onPage('Einzelabrechnung 2025').map((h) => h.kind), ['hoa']);
});

test('3: up to 120 pages; a later call that fails is made once more; unreadable pages are named', async () => {
  const ask = () => textOf({ email: ME, name: 'a.pdf', base64: 'eA==' });
  let failures = 1;
  const paged = (total, extra = {}) => (a) => {
    if (a.fromPage === 9 && failures-- > 0) throw new Error('Zeitueberschreitung');
    const to = Math.min(a.fromPage + 7, total);
    return { text: Array.from({ length: to - a.fromPage + 1 }, (_, i) => `Seite ${a.fromPage + i}:\nText`).join('\n\n'), totalPages: total, nextPage: to < total ? to + 1 : null, ...(a.fromPage === 1 ? extra : {}) };
  };
  fx.textOverride = paged(62); calls.length = 0;
  const all = await ask(); assert.equal(all.missing, ''); assert.match(all.text, /Seite 62:/); assert.equal(calls.filter(([, a]) => a.fromPage === 9).length, 2);
  failures = 2; assert.match((await ask()).missing, /ab Seite 9 nicht gelesen/);
  failures = 0; fx.textOverride = paged(62, { unread: [3, 5] }); assert.equal((await ask()).missing, 'Seite 3, 5 nicht gelesen');
  fx.textOverride = null;
});

test('4: administrator and object numbers are no part of the title of property papers, the year is', () => {
  const links = [{ kind: 'unit', label: 'Musterstraße 3a, WE 7' }];
  const doc = { main_cat: 'immobilien', doc_type: 'hoa_statement', links, period_from: '2025-01-01', period_to: '2025-12-31', invoice_no: '33 51', contract_no: '4709.04111.02', subject: 'x' };
  assert.equal(title(doc), 'Hausgeldabrechnung 2025 – Musterstraße 3a, WE 7');
  for (const doc_type of ['heating_costs', 'operating_costs', 'business_plan']) assert.match(title({ ...doc, doc_type, invoice_no: '111001' }), / 2025 – Musterstraße/);
  assert.equal(title({ ...doc, doc_type: 'meeting_minutes', period_from: null, period_to: null, doc_date: '2026-05-04' }), 'Protokoll Eigentümerversammlung 2026 – Musterstraße 3a, WE 7');
  assert.equal(title({ ...doc, links: [], subject: 'Abrechnung 111001 WE23-ET:MUSTER 4709.04111.02 33 51' }), 'Hausgeldabrechnung 2025 – Abrechnung');
  assert.equal(title({ ...doc, doc_type: 'invoice', subject: '', invoice_no: '111001' }), 'Rechnung 111001 – Musterstraße 3a, WE 7'); // an invoice keeps its number
});

test('6: a summary of a statement that is a part already is no doubt; a resolution page is never a minutes', async () => {
  const sheet = 'Informationsblatt für Eigentümer\nHausgeldabrechnung 01.01.2025 - 31.12.2025';
  const real = 'Hausgeldabrechnung 2025 - Einzelabrechnung';
  const pages = (...t) => t.map((text, i) => ({ page: i + 1, text }));
  assert.deepEqual(headlines.onPage(sheet), []);
  const doubt = (...t) => headlines.uncovered(pages(...t), [[3]]).map((h) => h.page);
  assert.deepEqual(doubt('Einladung', sheet, real), []);
  assert.deepEqual(doubt('Einladung', 'Hausgeldabrechnung 2025', real), []); // also without the word on the sheet
  assert.deepEqual(doubt('Einladung', 'Hausgeldabrechnung 2024', real), [2]); // another year
  assert.deepEqual(doubt('Einladung', 'Wohnung 8\nHausgeldabrechnung 2025', `Wohnung 7\n${real}`), [2]); // another flat
  assert.deepEqual(headlines.onPage('Tagesordnungspunkte und Beschlussanträge\nNiederschriften'), []);
  split.setChat(async () => JSON.stringify({ kind: 'package', what: 'ETV', extracts: [{ pages: '3' }] }));
  const plan = await split.plan(['Einladung', sheet, real].map((t, i) => `Seite ${i + 1}:\n${t}`).join('\n\n'), 3);
  assert.equal(plan.doubt, '');
  split.setChat(null);
});

test('7: the single sheets about the reserve have titles of their own', () => {
  const doc = { main_cat: 'immobilien', doc_type: 'hoa_statement', links: [{ kind: 'unit', label: 'Musterstraße 3a, WE 7' }], period_from: '2025-01-01', period_to: '2025-12-31', text_excerpt: 'Seite 1:\nAbrechnung Rücklage 2025' };
  assert.equal(title(doc), 'Abrechnung Rücklage 2025 – Musterstraße 3a, WE 7');
  assert.equal(title({ ...doc, doc_type: 'business_plan', period_from: '2026-01-01', period_to: '2026-12-31', text_excerpt: 'Plan Erhaltungsrücklage 2026' }), 'Plan Rücklage 2026 – Musterstraße 3a, WE 7');
  assert.match(title({ ...doc, text_excerpt: 'Seite 1:\nHausgeldabrechnung 2025\nText\n\nSeite 2:\nAbrechnung Rücklage' }), /^Hausgeldabrechnung 2025/);
});

test('8: a letter whose content names nothing own takes the one house of the mail subject; the recipient is no object, a foreign property waits', async () => {
  assert.equal(extract.normalize('{"recipient":"Beispielweg 4"}').recipient, 'Beispielweg 4');
  split.setChat(async () => '{"kind":"one"}');
  const letter = { category: 'immobilien', doc_type: 'correspondence', period_from: '', period_to: '', recipient: 'Beispielweg 4, 12345 Musterstadt' };
  const mail = async (id, units) => {
    answers(id, { ...letter, units });
    const sent = await mailIn(attach(`msg${id}`, Buffer.from(`%PDF-1.4 ${id}`), { subject: 'Kundenportal Musterstraße 1' }));
    return json(`/api/documents/${sent.number}`);
  };
  const units = ['Liegenschaft 4711', 'Beispielweg 4'];
  const app = require('../lib/apps');
  const real = app.matchUnit; app.matchUnit = async (_u, text) => (/Kundenportal/.test(text) ? { unit_key: 'U-10', label: 'Musterstraße 1 WE 10' } : null);
  try {
    const own = await mail('k1', units);
    assert.deepEqual([own.status, own.links.filter((l) => l.kind === 'unit').map((l) => l.ref), own.uncertain.includes('unit')], ['filed', ['U-10'], false]);
    const foreign = await mail('k2', ['Anderswo 9']);
    assert.deepEqual([foreign.status, foreign.links.filter((l) => l.kind === 'unit').length], ['review', 0]);
  } finally { app.matchUnit = real; split.setChat(null); }
});

test('9: a technical cause is tried again on its own, „Zu prüfen“ only afterwards', async () => {
  split.setChat(async () => '{"kind":"one"}');
  fx.textOverride = () => ({ text: 'Seite 1:\nText von z1', totalPages: 1, nextPage: null, unread: [1] });
  const open = async () => (await json('/api/documents?status=review,error')).items.map((d) => d.number);
  let d = await scan('z1', ['x'], {});
  for (const tries of [1, 2]) {
    assert.deepEqual([d.status, d.tries, d.in_progress], ['error', tries, true]);
    assert.ok(!(await open()).includes(d.number));
    await json('/api/watch/run', { method: 'POST' }); d = await docOf('z1');
  }
  assert.deepEqual([d.status, d.in_progress], ['review', false]); assert.match(d.problem, /Text unvollständig: Seite 1/);
  assert.ok((await open()).includes(d.number));
  fx.textOverride = null; split.setChat(null);
});

test('10: a sum line is no headline; the metering pages inside a Wohngeldabrechnung become a heating statement of the flat', async () => {
  for (const t of ['Saldo der Abrechnung\nWohngeld lt. Wirtschaftsplan: 5.124,00 €', 'Wohngeld laut Wirtschaftsplan', 'Vorschuss gem. Wirtschaftsplan', 'Betrag aus Wirtschaftsplan', 'Soll nach Wirtschaftsplan', 'lt Wirtschaftsplan', 'Wirtschaftsplan 120,00', 'Hausgeldabrechnung 5,00 EUR']) assert.deepEqual(headlines.onPage(t), [], t);
  const service = 'Ihre Abrechnung\nfür Heizung, Warmwasser, Kaltwasser\nund Betriebskosten 2025';
  assert.deepEqual(headlines.onPage(service).map((h) => [h.kind, h.year]), [['heating', '2025']]);
  split.setChat(async () => '{"kind":"one"}');
  const whole = await scan('w1', ['Wohngeldabrechnung 2025\nText von w1', 'Saldo der Abrechnung\nWohngeld lt. Wirtschaftsplan: 5.124,00 €', `${service}\nText von w1a`, 'Verbrauchswerte'], { doc_type: 'hoa_statement' });
  assert.deepEqual([whole.status, whole.children.map((c) => c.pages)], ['filed', ['3-4']]);
  const heat = await json(`/api/documents/${whole.children[0].number}`);
  assert.deepEqual([heat.doc_type, heat.status, heat.period_from, heat.links.filter((l) => l.kind === 'unit').map((l) => l.ref)], ['heating_costs', 'filed', '2025-01-01', ['U-10']]);
  split.setChat(null);
});

test('5: „Erneut prüfen“ reads the same row again, keeps what a person set, only for own waiting documents', async () => {
  split.setChat(async () => '{"kind":"one"}');
  const d = await scan('r1', ['Text von r1'], { units: ['Musterstraße 1, Wohnung 10', 'Wohnung 11'], sender: 'Falsch GmbH' });
  assert.equal(d.status, 'review');
  await json(`/api/documents/${d.number}`, { method: 'PATCH', body: { sender_name: 'Von Hand GmbH' } });
  const url = `/api/documents/${d.number}/retry`;
  await assert.rejects(json(url, { method: 'POST', role: 'user' }), { status: 403 });
  await assert.rejects(json(url, { method: 'POST', as: 'other@beispiel.de' }), { status: 403 });
  await assert.rejects(json(url, { method: 'POST', headers: { origin: 'http://evil.example' } }), { status: 403 });
  fx.ANSWERS.r1 = { ...base, sender: 'Neu GmbH', subject: 'Heizung' };
  const rows = rowCount();
  const now = await again(d);
  assert.deepEqual([now.number, now.status, now.sender_name, now.uncertain.includes('unit'), rowCount()], [d.number, 'filed', 'Von Hand GmbH', false, rows]);
  await assert.rejects(json(url, { method: 'POST' }), { status: 409 }); // filed: nothing to do
});

test('5: given up after three tries, and a scan that was not split because text was missing', async () => {
  split.setChat(async () => '{"kind":"one"}');
  fx.chatFail.add('t1');
  let d = await scan('t1', ['Text von t1'], {});
  for (let i = 0; i < 3; i++) await json('/api/watch/run', { method: 'POST' });
  d = await docOf('t1'); assert.deepEqual([d.status, d.tries], ['review', 3]);
  fx.chatFail.delete('t1');
  const rows = rowCount();
  const read = await again(d); assert.deepEqual([read.status, rowCount()], ['filed', rows]);

  const full = 'Seite 1:\nText von s1\n\nSeite 2:\nHausgeldabrechnung 2025\nText von s1a';
  fx.textOverride = () => ({ text: 'Seite 1:\nText von s1', totalPages: 2, nextPage: null, unread: [2] });
  await scan('s1', ['x', 'y'], { doc_type: 'meeting_invitation' });
  await json('/api/watch/run', { method: 'POST' }); await json('/api/watch/run', { method: 'POST' });
  const held = await docOf('s1');
  assert.match(held.problem, /Text unvollständig: Seite 2 nicht gelesen/);
  fx.textOverride = full;
  split.setChat(async () => JSON.stringify({ kind: 'package', what: 'ETV', extracts: [{ pages: '2' }] }));
  fx.ANSWERS.s1a = { ...base, doc_type: 'hoa_statement' };
  const whole = await again(held);
  assert.deepEqual([whole.status, whole.children.length, whole.hints.filter((h) => /unvollständig/.test(h))], ['filed', 1, []]);
  // once more with a waiting package: the part that exists is not made again
  documents.update(whole.id, { status: 'review' }); documents.addHint(whole.id, 'Enthält vermutlich auch: Hausgeldabrechnung (Seite 2), bitte prüfen');
  const before = rowCount();
  assert.deepEqual([(await again(whole)).children.length, rowCount()], [1, before]);
  fx.textOverride = null;
});

test('5: a mail document read again never goes to finance', async () => {
  split.setChat(async () => '{"kind":"one"}');
  answers('m1', { category: 'immobilien', doc_type: 'invoice', units: ['Musterstraße 1, Wohnung 10'], to_pay: true });
  fx.chatFail.add('m1');
  const sent = await mailIn(attach('msgm1', Buffer.from('%PDF-1.4 m1')));
  const d = await json(`/api/documents/${sent.number}`); assert.equal(d.status, 'error');
  fx.chatFail.delete('m1'); seen.finance.length = 0;
  const read = await again(d);
  assert.deepEqual([read.status, read.channel, seen.finance.length], ['filed', 'mail', 0]);
  split.setChat(null);
});
