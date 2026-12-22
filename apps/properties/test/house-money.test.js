'use strict';
/** The rows of the owners' statement: what the model copied is computed again, and only what adds up is taken over by itself. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./letter-fixtures');
const { make, flat, me, closeDb } = require('./review-helpers');
const { parse } = require('../lib/house-money-rows');
const house = require('../lib/house-money-import');
const utility = require('../lib/utility');
const records = require('../lib/records');
const gateway = require('../lib/gateway');

const row = (title, amount, more = {}) => ({ title, cost_type: 'cleaning', section: 'allocatable', metered: false, total: '1000.00', key: 'area', key_share: '50', key_total: '500', amount, ...more });
const ROWS = [row('040300 Hausreinigung:', '100.00'), row('Wartungsbeträge', '100.00', { cost_type: 'repair' }), row('Verwaltung', '30.00', { cost_type: 'management_fee', section: 'other', total: '30.00', key_total: '50' }),
  row('Heizung laut Messdienst', '400.00', { cost_type: 'combined_heating', metered: true, total: null, key: 'direct' })];
const paper = (rows, sum) => JSON.stringify({ rows, sum_all: sum, period_from: '2025-01-01', period_to: '2025-12-31' });
const PERIOD = { period_from: '2025-01-01', period_to: '2025-12-31' };
let others; let answer; let asked = 0;

before(async () => {
  others = await fx.startOthers(); fx.documents.D000001 = await fx.sharedPdf([Array(8).fill('Hausgeldabrechnung Beispiel 2025').join('\n')]);
  gateway.setRpc(async () => ({ content: [{ text: JSON.stringify({ text: 'Hausgeldabrechnung' }) }] }));
  house.setAsk(async ({ model }) => { asked += 1; assert.equal(model, 'tier:quality'); return answer; });
});
after(async () => { gateway.setRpc(null); house.setAsk(null); await others.close(); closeDb(); });

/** A flat with the paper stored, heating from the metering company, and a draft. */
function drafted(items = []) {
  const f = flat({ items }); const cs = f.statement;
  records.update('cost_statement', cs, { document_ref: 'D000001', version: 1 }, me);
  make('cost_statement', { unit: f.unit, ...PERIOD, source: 'meter', status: 'complete', document_ref: 'D000002', children: { cost_item: [{ cost_type: 'combined_heating', amount_cents: 40000, allocation_key: 'direct', co2_landlord_cents: 0 }] } });
  const p = utility.saveDraft(f.agreement, PERIOD, me);
  return { ...f, cs, nk: p.statement.number, version: p.statement.version, items: () => records.list('cost_item', { cost_statement: cs }).items };
}
const labels = (p) => p.lines.filter((l) => l.kind === 'cost').map((l) => l.label.replace(/^.*?: /, ''));

test('parse: account numbers go, maintenance under „umlagefähig“ stays with the tenant, sums are compared', () => {
  const good = parse(paper(ROWS, '-630.00'));
  assert.deepEqual([good.checked, good.problems], [true, []]);
  assert.equal(good.sum_cents, 63000);
  assert.deepEqual(good.rows.map((r) => [r.title, r.cost_type, r.allocatable]), [['Hausreinigung', 'cleaning', true], ['Wartungsbeträge', 'other_operating', true], ['Verwaltung', 'management_fee', false], ['Heizung laut Messdienst', 'combined_heating', true]]);
  assert.match(parse(paper(ROWS, '700.00')).problems.join(), /laut Beleg 700,00 €, gelesen 630,00 €/);
  assert.match(parse(paper([row('Garten', '99.00')], '99.00')).problems.join(), /ergibt nicht 99,00 €/);
  assert.match(parse(paper(ROWS, null)).problems.join(), /keine lesbare Summe/);
  assert.match(parse('{"rows":[{"title":"abgeschn').problems.join(), /keine Kostentabelle/);
  assert.deepEqual(parse(paper([row('Müll', '100.00'), row('Müll', '100.00'), row('Null', '0.00')], '200.00')).rows.map((r) => r.title), ['Müll', 'Müll (2)']);
});

test('taken over by itself: the lump sum gives way, only allocatable rows count, heating not twice', async () => {
  answer = paper(ROWS, '630.00');
  const d = drafted([{ cost_type: 'weg_operating', amount_cents: 20000 }]);
  const out = await house.importRows(d.nk, { version: d.version }, me, null);
  assert.deepEqual(out.house_money, [{ document_ref: 'D000001', written: true, added: 3, skipped: ['Heizung laut Messdienst'], problems: [] }]);
  assert.equal(out.costs_cents, 60000); assert.ok(labels(out).includes('Hausreinigung')); assert.ok(!labels(out).includes('Verwaltung'));
  assert.deepEqual(d.items().map((i) => i.title).sort(), ['Hausreinigung', 'Verwaltung', 'Wartungsbeträge']);
  // once more: nothing twice, a changed name stays
  const first = d.items().find((i) => i.title === 'Hausreinigung');
  records.update('cost_item', first.number, { title: 'Treppenhaus', version: first.version }, me);
  const again = await house.importRows(d.nk, { version: out.statement.version }, me, null);
  assert.equal(again.house_money[0].added, 0); assert.ok(labels(again).includes('Treppenhaus')); assert.equal(d.items().length, 3);
});

test('does not add up: nothing is written until somebody accepts, and then it is not read a second time', async () => {
  answer = paper(ROWS, '999.00');
  const d = drafted(); asked = 0;
  const out = await house.importRows(d.nk, { version: d.version }, me, null);
  assert.equal(out.house_money[0].written, false); assert.match(out.house_money[0].problems.join(), /999,00/); assert.equal(d.items().length, 0);
  const taken = await house.importRows(d.nk, { version: d.version, accept: out.house_money[0].reading }, me, null);
  assert.equal(taken.house_money[0].written, true); assert.equal(asked, 1); assert.equal(d.items().length, 3);
  assert.deepEqual(out.house_money[0].rows.map((r) => r.state), ['new', 'new', 'new', 'metered']);
  // what stayed open is said until somebody has compared
  const open = (p) => p.warnings.some((w) => /blieb etwas offen/.test(w));
  assert.equal(open(taken), true); assert.match(records.get('cost_statement', d.cs).paper_note, /999,00/);
  assert.equal(open(await house.importRows(d.nk, { version: taken.statement.version, settled: true }, me, null)), false);
});

test('accept counts only for the reading that was shown', async () => {
  answer = paper(ROWS, '999.00'); const d = drafted();
  const out = await house.importRows(d.nk, { version: d.version, accept: 'kenne-ich-nicht' }, me, null);
  assert.equal(out.house_money[0].written, false); assert.equal(d.items().length, 0);
});

test('repairs the paper calls allocatable stay hidden and are asked about; each part has its own sum', () => {
  const rows = [row('Reinigung', '100.00'), row('Reparatur Dach', '100.00', { cost_type: 'repair' }), row('Bankservice', '100.00', { cost_type: 'non_allocatable' }), row('Kassenprüfung', '100.00', { cost_type: 'non_allocatable' }), row('Aufzugsprüfung', '100.00', { cost_type: 'repair' })];
  const out = parse(paper(rows, '500.00'));
  assert.deepEqual(out.rows.map((r) => r.allocatable), [true, false, false, false, true]); assert.match(out.problems.join(), /Reparatur Dach 100,00 €.*nicht umlagefähig.*Bankservice.*Kassenprüfung/s);
  const swapped = JSON.parse(paper([row('Reinigung', '100.00'), row('Verwaltung', '100.00', { cost_type: 'management_fee', section: 'other' })], '200.00'));
  assert.match(parse(JSON.stringify({ ...swapped, sum_allocatable: '80.00', sum_other: '120.00' })).problems.join(), /Umlagefähige Kosten laut Beleg 80,00 €/);
});

test('read again after a correction: the line is known by its paper, never entered twice; own lines are no question', async () => {
  answer = paper(ROWS, '630.00'); const d = drafted();
  const out = await house.importRows(d.nk, { version: d.version }, me, null);
  const item = d.items().find((i) => i.title === 'Hausreinigung');
  const items = require('../lib/statement-items');
  const changed = items.change(d.nk, item.number, { version: out.statement.version, item_version: item.version, title: 'Treppenhaus', amount_cents: 11000 }, me);
  const own = items.add(d.nk, { version: changed.statement.version, cost_type: 'garden', title: 'Hecke', amount_cents: 500 }, me);
  const again = await house.importRows(d.nk, { version: own.statement.version }, me, null);
  assert.deepEqual([again.house_money[0].written, again.house_money[0].added, again.house_money[0].problems], [true, 0, []]);
  assert.equal(d.items().find((i) => i.title === 'Treppenhaus').amount_cents, 11000); assert.equal(d.items().length, 4);
});

test('a line corrected before the paper was stored with it is known by its name', async () => {
  answer = paper(ROWS, '630.00'); const d = drafted();
  records.create('cost_item', { cost_statement: d.cs, cost_type: 'cleaning', title: 'Hausreinigung', amount_cents: 11000 }, me);
  const out = await house.importRows(d.nk, { version: d.version }, me, null);
  assert.equal(out.house_money[0].added, 2); assert.equal(d.items().filter((i) => i.title === 'Hausreinigung').length, 1);
});

test('a slow paper: the answer says so, asking again joins the same reading', async () => {
  answer = paper(ROWS, '630.00'); const d = drafted(); let n = 0; let go;
  house.setAsk(() => { n += 1; return new Promise((r) => { go = () => r(answer); }); }, 30);
  assert.deepEqual(await house.importRows(d.nk, { version: d.version }, me, null), { reading: true });
  assert.deepEqual(await house.importRows(d.nk, { version: d.version }, me, null), { reading: true });
  go();
  assert.equal((await house.importRows(d.nk, { version: d.version }, me, null)).house_money[0].written, true); assert.equal(n, 1);
  house.setAsk(async () => answer);
});

test('no paper, a stale version: said, and nothing changes', async () => {
  const f = flat(); const p = utility.saveDraft(f.agreement, PERIOD, me);
  await assert.rejects(house.importRows(p.statement.number, { version: 1 }, me, null), (e) => e.code === 'no_paper');
  answer = paper(ROWS, '630.00'); const d = drafted();
  await assert.rejects(house.importRows(d.nk, { version: 99 }, me, null), /inzwischen geändert/); assert.equal(d.items().length, 0);
});
