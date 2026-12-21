'use strict';
/**
 * DMS (21.12.2026): scanned yearly statements are read, cut apart and put to the flat (for the Nebenkostenabrechnung). Data made up
 * (Musterstraße 1, Erika Mustermann).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const fx = require('./dms-fixture');
const split = require('../lib/split');
const extract = require('../lib/extract');
const headlines = require('../lib/headlines');
const nameTemplates = require('../lib/name-templates');
const { getDb } = require('../lib/db');

const { drive, seen, json } = fx;
before(async () => { await fx.setup(); await json('/api/watch', { method: 'PUT', body: { inbox: 'INBOX00001' } }); });
after(fx.teardown);
for (const k of ['f1', 'f2', 'f3']) delete drive[k];

// the model: metadata by the marker „Text von <id>“ of the first page it is given, the splitting by the answers of the test
const base = { category: 'immobilien', sender: 'Muster Hausverwaltung GmbH', date: '2026-11-20', units: ['Musterstraße 1, Wohnung 10'], period_from: '2025-01-01', period_to: '2025-12-31' };
extract.setChat(async ({ messages }) => JSON.stringify(fx.ANSWERS[/Text von (\w+)/.exec(messages[1].content)[1]]));
let asked = [];
const splitting = (...answers) => { asked = []; split.setChat(async ({ messages }) => { asked.push(messages[0].content); const a = answers[Math.min(asked.length, answers.length) - 1]; if (a instanceof Error) throw a; return typeof a === 'string' ? a : JSON.stringify(a); }); };
const pages = (...texts) => texts.map((t, i) => `Seite ${i + 1}:\n${t}`).join('\n\n');
let size = 210;
async function scan(id, texts, answers = {}) {
  const d = await PDFDocument.create(); for (let i = 0; i < texts.length; i++) d.addPage([size += 1, 200]);
  drive[id] = { name: `${id}.pdf`, parent: 'INBOX00001', pdf: Buffer.from(await d.save()), text: pages(...texts) };
  for (const [key, a] of Object.entries(answers)) fx.ANSWERS[key] = { ...base, ...a };
  return json('/api/watch/run', { method: 'POST' });
}
const rows = (id) => getDb().prepare('SELECT number FROM documents WHERE drive_id = ? OR source_ref LIKE ? ORDER BY id').all(id, `split:${id}:%`);
const docs = async (id) => Promise.all(rows(id).map((r) => json(`/api/documents/${r.number}`)));
const shape = async (id) => (await docs(id)).map((d) => [d.doc_type, d.pages, d.status]);

const HGA = (id, year = 2025) => `Muster Hausverwaltung GmbH\nHausgeldabrechnung ${year} - Einzelabrechnung\nText von ${id}`;
const HEAT = (id) => `Muster Messdienst\nHeizkostenabrechnung 2025\nText von ${id}`;
const PLAN = (id) => `Wirtschaftsplan 2027\nText von ${id}`;

test('headlines: also with OCR noise and spaced letters; agenda, lists and running text do not count', () => {
  const kind = (t) => headlines.onPage(t).map((h) => h.kind);
  for (const t of ['Hausge1dabrechnung 2025', 'HAUSGELDABRECHNUNG 2025', 'H A U S G E L D A B R E C H N U N G', 'Einzelabrechnung 2025']) assert.deepEqual(kind(t), ['hoa'], t);
  assert.deepEqual(kind('Heiz- und Warmwasserkostenabrechnung'), ['heating']); assert.deepEqual(kind('Protoko11 der Eigentümerversammlung'), ['minutes']);
  assert.deepEqual(kind('Grundsteuerbescheid'), ['tax']); assert.deepEqual(kind('Nebenkostenabrechnung 2025'), ['operating']);
  for (const t of ['Tagesordnung\nWirtschaftsplan 2027', '3. Genehmigung der Hausgeldabrechnung 2025', '- Wirtschaftsplan 2027', 'Beschluss über den Wirtschaftsplan', 'Die Heizkostenabrechnung folgt im Januar.', 'Übergabeprotokoll']) assert.deepEqual(kind(t), [], t);
  assert.deepEqual(headlines.others([{ page: 1, text: 'Hausgeldabrechnung 2025' }, { page: 2, text: 'Hausgeldabrechnung 2025' }]), [], 'continuation pages');
});

test('invitation + Hausgeld + Heizkosten + Wirtschaftsplan: the package stays whole, each statement is a document of the flat', async () => {
  splitting({ kind: 'package', what: 'ETV', extracts: [{ pages: '2' }, { pages: '3' }, { pages: '4' }] });
  await scan('e1', ['Einladung zur Eigentümerversammlung\nText von e1\nTagesordnung\n1. Wirtschaftsplan', HGA('e1a'), HEAT('e1b'), PLAN('e1c')],
    { e1: { doc_type: 'meeting_invitation' }, e1a: { doc_type: 'hoa_statement' }, e1b: { doc_type: 'heating_costs' }, e1c: { doc_type: 'business_plan', period_from: '2027-01-01', period_to: '2027-12-31' } });
  assert.deepEqual(await shape('e1'), [['meeting_invitation', '', 'filed'], ['hoa_statement', '2', 'filed'], ['heating_costs', '3', 'filed'], ['business_plan', '4', 'filed']]);
  const heat = (await docs('e1'))[2]; assert.deepEqual(heat.links.filter((l) => l.kind === 'unit').map((l) => l.ref), ['U-10']);
  assert.match(heat.folder_path, /03_Hausgeldabrechnungen/); assert.match(heat.title, /^Heizkostenabrechnung 2025/); assert.equal(asked.length, 1);
  assert.equal(seen.finance.length, 0);
});

test('minutes with annexes and a Hausgeld statement with its Heizkosten annex: nested extracts', async () => {
  splitting({ kind: 'package', what: 'Protokoll', extracts: [{ pages: '2-3' }, { pages: '3', what: 'Heizkostenabrechnung' }] });
  await scan('p1', ['Protokoll der Eigentümerversammlung\nText von p1', HGA('p1a'), HEAT('p1b')], { p1: { doc_type: 'meeting_minutes' }, p1a: { doc_type: 'hoa_statement' }, p1b: { doc_type: 'heating_costs' } });
  assert.deepEqual(await shape('p1'), [['meeting_minutes', '', 'filed'], ['hoa_statement', '2-3', 'filed'], ['heating_costs', '3', 'filed']]);
  splitting({ kind: 'package', what: 'HGA', extracts: [{ pages: '2' }] });
  await scan('h1', [HGA('h1'), HEAT('h1a')], { h1: { doc_type: 'hoa_statement' }, h1a: { doc_type: 'heating_costs' } });
  assert.deepEqual(await shape('h1'), [['hoa_statement', '', 'filed'], ['heating_costs', '2', 'filed']]);
});

test('two years in one scan are two documents; a second run makes nothing new', async () => {
  splitting('{"kind":"one"}', { kind: 'separate', documents: [{ pages: '1' }, { pages: '2' }] });
  await scan('y1', [HGA('y1a', 2024), HGA('y1b', 2025)], { y1a: { doc_type: 'hoa_statement', period_from: '2024-01-01', period_to: '2024-12-31' }, y1b: { doc_type: 'hoa_statement' } });
  assert.equal(asked.length, 2); assert.match(asked[1], /page 2 carries the headline "Hausgeldabrechnung"/);
  assert.deepEqual(await shape('y1'), [['hoa_statement', '1', 'filed'], ['hoa_statement', '2', 'filed']]);
  await json('/api/watch/run', { method: 'POST' }); assert.equal(rows('y1').length, 2);
});

test('the model stays with „one“ or answers nonsense: a hint names page and kind, the document waits', async () => {
  for (const [id, answer] of [['n1', '{"kind":"one"}'], ['n2', 'Unsinn'], ['n3', new Error('Modell weg')]]) {
    splitting(answer);
    await scan(id, ['Einladung\nText von ' + id, 'Tagesordnung', HEAT(`${id}a`)], { [id]: { doc_type: 'meeting_invitation' } });
    const [d] = await docs(id);
    assert.equal(asked.length, 2); assert.equal(d.status, 'review'); assert.equal(d.problem, 'Enthält vermutlich auch: Heizkostenabrechnung (Seite 3), bitte prüfen'); assert.ok(d.hints.includes(d.problem));
  }
  // a split that leaves one out: the parts are made, the hint stays on the whole
  splitting({ kind: 'package', what: 'ETV', extracts: [{ pages: '2' }] });
  await scan('n4', ['Einladung\nText von n4', HGA('n4a'), 'weiter', PLAN('n4b')], { n4: { doc_type: 'meeting_invitation' }, n4a: { doc_type: 'hoa_statement' } });
  const [whole, part] = await docs('n4'); assert.deepEqual([whole.status, part.status], ['review', 'filed']); assert.match(whole.problem, /Wirtschaftsplan \(Seite 4\)/);
});

test('only mentioned in the agenda: nothing is asked twice, nothing is cut', async () => {
  splitting('{"kind":"one"}');
  await scan('a1', ['Einladung\nText von a1', 'Tagesordnung\nWirtschaftsplan 2027\nHausgeldabrechnung 2025'], { a1: { doc_type: 'meeting_invitation' } });
  assert.equal(asked.length, 1); assert.deepEqual(await shape('a1'), [['meeting_invitation', '', 'filed']]);
});

test('yearly statements without period are marked, without a clear flat they wait; a person can file them', async () => {
  splitting('{"kind":"one"}');
  await scan('q1', ['Text von q1'], { q1: { doc_type: 'heating_costs', period_from: '', period_to: '' } });
  const [a] = await docs('q1'); assert.deepEqual([a.status, a.uncertain.includes('period_from'), a.uncertain.includes('period_to')], ['filed', true, true]);
  await scan('q2', ['Text von q2'], { q2: { doc_type: 'operating_costs', units: ['Musterstraße 1, Wohnung 10', 'Anderswo 3'] } });
  const [b] = await docs('q2'); assert.deepEqual([b.status, b.problem], ['review', 'Wohnung fehlt oder ist nicht eindeutig']);
  assert.equal((await json(`/api/documents/${b.number}/file`, { method: 'POST' })).status, 'filed');
});

test('an existing database gets the start template of the new type once, a changed one is left alone', () => {
  const db = getDb(); const key = 'immobilien/heating_costs';
  db.prepare('DELETE FROM meta WHERE key = ?').run(`name_templates_seed:${key}`); db.prepare('DELETE FROM name_templates WHERE key = ?').run(key);
  nameTemplates.seed(db); assert.match(nameTemplates.rowOf('doc_type', key).title_tpl, /Zeitraum:JJJJ/);
  nameTemplates.save('doc_type', key, { title_tpl: 'Eigene {Art}' }, 'x');
  db.prepare('DELETE FROM meta WHERE key = ?').run(`name_templates_seed:${key}`); nameTemplates.seed(db);
  assert.equal(nameTemplates.rowOf('doc_type', key).title_tpl, 'Eigene {Art}');
});
