/** Guards of release, handover and the repair section. Invented data only. */
const http = require('node:http');
const { DatabaseSync } = require('node:sqlite');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./letter-fixtures');
const records = require('../lib/records');
const utility = require('../lib/utility');
const repairs = require('../lib/repairs');
const { delivery } = require('../lib/delivery');
const letter = require('../lib/letter');
const { resolve } = require('../lib/values');
const { today, addDays } = require('../lib/dates');
const db = require('../lib/db');

const me = { email: 'erika@beispiel.de', role: 'admin', via: 'web' };
const make = (object, body) => records.create(object, body, me).number;
const refuses = (fn, pattern) => assert.throws(fn, (e) => !!e.status && pattern.test(e.message), String(pattern));
const YEAR = { year: 2025 };
const PERIOD = { from: '2025-01-01', to: '2025-12-31' };

/** Cost rows as GET /api/external/costs of BH Vorgänge answers them. */
let costs = [];
const stub = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ items: costs.filter((c) => c.case.units.some((u) => u.ref === url.searchParams.get('unit'))) }));
});
let others;
before(async () => {
  others = await fx.startOthers(); // contacts and BH Versand; the cost rows come from the stub above
  await new Promise((r) => stub.listen(0, '127.0.0.1', r));
  process.env.BH_CASES_URL = `http://127.0.0.1:${stub.address().port}`;
});
after(async () => { stub.close(); await others.close(); db.closeDb(); });

const WATER = [['water', 150000]];
let n = 0;
function flat({ items = WATER, source = 'weg', more = {}, heating = 'prepayment', terms, extra = [] } = {}) {
  n += 1;
  const property = make('property', { name: `WEG Beispiel ${n}` });
  const building = make('building', { property, street: 'Musterstraße', house_no: String(n), zip: '10115', city: 'Berlin' });
  const unit = make('unit', { building, unit_no: 'WE 1', kind: 'flat', finance_unit_key: `k-${n}` });
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: heating, start_on: '2025-01-01', ...more,
    children: { agreement_unit: [{ unit }], agreement_party: [{ role: 'tenant_main', contact_ref: 'C000001', contact_label: 'Max Beispiel' }],
      term: terms || [{ kind: 'service_advance', amount_cents: 10000, valid_from: '2025-01-01' }] } });
  for (const [s, list] of [[source, items], ...extra]) {
    make('cost_statement', { unit, period_from: '2025-01-01', period_to: '2025-12-31', source: s, status: 'complete', children: { cost_item: list.map(([cost_type, amount_cents]) => ({ cost_type, amount_cents, allocation_key: 'direct' })) } });
  }
  return { unit, agreement, key: `k-${n}` };
}
const HEATED = [['water', 100000], ['heating', 50000]];
let id = 0;
const cost = (f, amount_cents, over = {}) => { id += 1; return { id, description: `Armatur ${id}`, amount_cents, invoice_on: '2025-05-10', document_ref: `D0000${String(10 + id)}`, issuer_ref: '', issuer_label: `Firma ${id}`,
  bearer: 'owner', paid_by: 'owner', paid_on: '2025-05-20', tx_id: id, allocate: 'open', case: { number: `V00000${id}`, trade: '', units: [{ ref: f.key, label: f.key }] }, ...over }; };
const fetched = (f) => repairs.fetchCosts(resolve('agreement', f.agreement), PERIOD, me);
const decide = async (f, ref, decision) => repairs.decide(f.agreement, { ...YEAR, items: [{ cost_ref: String(ref), decision }] }, me, PERIOD, await fetched(f));
async function release(f, query = {}, confirm = {}) {
  const found = await fetched(f);
  const version = utility.preview(f.agreement, { ...YEAR, ...query }).statement?.version;
  const draft = utility.saveDraft(f.agreement, { ...YEAR, ...query, ...(version ? { version } : {}) }, me, found);
  return utility.release(draft.statement.number, { version: draft.statement.version, confirm_scheduled_prepayments: true, confirm_co2_checked: true, ...confirm }, me, found);
}
const EVER = { confirm_missing_costs: true, missing_costs_reason: 'Heizung zahlt der Mieter direkt' };
const current = (number) => records.get('utility_statement', number);
const handed = async (number) => letter.handOver(number, { version: current(number).version }, me);
const lettered = async (number) => letter.release(number, { previous: null, check: (await letter.preview(number, {}, me)).check }, me);
const noted = (number) => delivery(number, { version: current(number).version, sent_on: '2026-02-01' }, me);

test('B1 handover and receipt only for the latest released version that is not cancelled', async () => {
  const f = flat({ items: HEATED });
  fx.equip(records, me, f);
  const first = (await release(f)).statement.number;
  await lettered(first); // the old version even has its letter
  const second = (await release(f, { correct: 1, paid_override_cents: 60000 })).statement.number;
  await assert.rejects(handed(first), (e) => e.status === 409 && e.message.includes(second));
  await assert.rejects(lettered(first), (e) => e.status === 409);
  refuses(() => noted(first), /neuere Fassung/);
  // BH Versand reads this before it enters anything into a case
  const superseded = (ref) => records.get('utility_statement', ref).superseded;
  assert.deepEqual([superseded(first), superseded(second)], [true, false]);
  await lettered(second);
  utility.cancel(second, { version: current(second).version, reason: 'falsch' }, me);
  await assert.rejects(handed(second), (e) => e.status === 409 && /storniert/.test(e.message));
  refuses(() => noted(second), /storniert/);
  assert.equal(superseded(second), true, 'the storno is a later version');
  await assert.rejects(handed(first), (e) => e.status === 409);
  assert.deepEqual((await letter.handOverYear({ year: 2025 }, me)).handed_over, [], 'the year handover leaves them alone as well');
  assert.equal(fx.shipments.length, 0);
  const third = (await release(f, { correct: 1 })).statement.number;
  await lettered(third);
  assert.deepEqual((await letter.handOverYear({ year: 2025 }, me)).handed_over.map((x) => x.statement), [third]);
  assert.equal((await handed(third)).shipment, fx.shipments[0].number);
  assert.deepEqual(fx.shipments.map((s) => s.external_key), [`properties:${third}`]);
  assert.equal(noted(third).sent_on, '2026-02-01');
});

test('B2 repairs alone and service charges of one year are both stored and released, in either order', async () => {
  for (const repairsFirst of [true, false]) {
    const f = flat({ items: HEATED });
    costs = [];
    if (!repairsFirst) assert.equal((await release(f)).released, true);
    costs = [cost(f, 8000)];
    await decide(f, id, 'accepted');
    assert.equal((await release(f, { repairs_only: 1 })).released, true);
    if (repairsFirst) assert.equal((await release(f)).released, true);
  }
  costs = [];
});

test('B2 an older database gets the new index', () => {
  db.closeDb();
  const conn = new DatabaseSync(require('../lib/config').DB_PATH);
  const name = conn.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'utility_statement' AND sql LIKE '%revision%'").get().name;
  conn.exec(`DROP INDEX ${name}`);
  conn.exec('PRAGMA user_version = 5');
  conn.close();
  assert.match(db.one('SELECT sql FROM sqlite_master WHERE name = ?', name).sql, /repairs_only/);
});

test('B3 an empty statement of the owners or missing heating costs lock the release until confirmed with a reason', async () => {
  for (const [items, message] of [[[['management_fee', 30000]], /keinen umlagefähigen Posten/], [WATER, /Heizkosten/]]) {
    const f = flat({ items });
    await assert.rejects(release(f), (e) => e.status === 409 && message.test(e.message));
    await assert.rejects(release(f, {}, { confirm_missing_costs: true }), (e) => /Grund/.test(e.message));
    await assert.rejects(release(f, {}, { missing_costs_reason: 'ohne Haken' }), (e) => e.status === 409);
    const p = utility.preview(f.agreement, YEAR);
    assert.ok(p.missing_costs.length && p.missing_costs.every((t) => p.blockers.includes(t)));
    const done = await release(f, {}, EVER);
    assert.equal(done.statement.missing_costs_reason, EVER.missing_costs_reason);
  }
  assert.equal((await release(flat({ items: WATER, heating: 'flat_rate' }))).released, true);
});

test('B4 heating, hot water and the combined item from two sources lock until one source is chosen', async () => {
  const f = flat({ items: [['water', 10000], ['combined_heating', 90000]], extra: [['meter', [['heating', 60000], ['hot_water', 30000]]]] });
  await assert.rejects(release(f), (e) => /zwei Quellen/.test(e.message));
  const p = utility.preview(f.agreement, { ...YEAR, heating_source: 'meter' });
  assert.deepEqual([p.costs_cents, p.blockers], [100000, []]);
  assert.equal(utility.preview(f.agreement, { ...YEAR, heating_source: 'weg' }).costs_cents, 100000);
  refuses(() => utility.preview(f.agreement, { ...YEAR, heating_source: 'x' }), /heating_source/);
  const done = await release(f, { heating_source: 'meter' });
  assert.deepEqual([done.released, done.statement.heating_source, done.costs_cents], [true, 'meter', 100000]);
});

test('S1 prepayment agreed but neither a position nor a paid amount: locked, 0 is allowed', async () => {
  const f = flat({ items: HEATED, terms: [] });
  await assert.rejects(release(f), (e) => /Vorauszahlung/.test(e.message) && /0 /.test(e.message));
  assert.equal((await release(f, { paid_override_cents: 0 })).released, true);
});

test('S5 a resolution is not dated in the future', () => {
  const { unit } = flat();
  refuses(() => make('charge', { unit, kind: 'house_money', amount_cents: 100, valid_from: '2025-01-01', status: 'resolved', resolved_on: addDays(today(), 1), document_ref: 'D000001' }), /Beschlossen am: nicht in der Zukunft/);
});

test('S6 a changed amount or a removed cost line locks the release until decided again', async () => {
  const f = flat({ items: HEATED });
  const row = cost(f, 8000);
  costs = [row];
  await decide(f, row.id, 'accepted');
  costs = [{ ...row, amount_cents: 5000 }];
  await assert.rejects(release(f), (e) => /neu entscheiden/.test(e.message));
  costs = [];
  await assert.rejects(release(f), (e) => /neu entscheiden/.test(e.message));
  const gone = utility.preview(f.agreement, YEAR, await fetched(f)).repairs.items.find((i) => i.cost_ref === String(row.id));
  assert.equal(gone.gone, true);
  await decide(f, row.id, 'rejected');
  assert.equal((await release(f)).released, true);
  costs = [];
});

test('S7 no internal hint about the clause in the way of calculation', async () => {
  for (const clause of ['unchecked', 'no', 'yes']) {
    const f = flat({ items: HEATED, more: { minor_repair_clause: clause, minor_repair_cents: 5000 } });
    costs = [cost(f, 8000)];
    await decide(f, id, 'accepted');
    const done = await release(f);
    assert.equal(done.lines.find((l) => l.kind === 'repair').way, 'Rechnung 80,00 €');
    const kept = db.one('SELECT clause_note, hint FROM repair_decision WHERE cost_ref = ?', String(id));
    assert.match(kept.clause_note, /Kleinreparaturklausel/);
    assert.ok(kept.hint);
  }
  costs = [];
});

test('BH Vorgänge: its answer is read as it is', async () => {
  const f = flat();
  costs = [cost(f, 8000), cost(f, 3000, { bearer: 'insurance' })];
  costs.push(cost(f, -1000, { case: costs[0].case }));
  const [a, b] = utility.preview(f.agreement, YEAR, await fetched(f)).repairs.items;
  assert.deepEqual([a.case_ref, a.supplier_label, a.done_on, a.amount_cents, a.locked], [costs[0].case.number, costs[0].issuer_label, '2025-05-10', 7000, []]);
  assert.match(b.locked.join(' '), /erstattet/);
  costs = [];
});
