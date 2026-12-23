/** Small repairs: proposals from BH Vorgänge, decision, own section of the statement; receipt and handover of a statement. Invented data only. */
const http = require('node:http');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./letter-fixtures');
const records = require('../lib/records');
const utility = require('../lib/utility');
const repairs = require('../lib/repairs');
const { delivery } = require('../lib/delivery');
const letter = require('../lib/letter');
const { resolve } = require('../lib/values');
const { today } = require('../lib/dates');
const { closeDb } = require('../lib/db');

const me = { email: 'erika@beispiel.de', role: 'admin', via: 'web' };
const make = (object, body) => records.create(object, body, me).number;
const refuses = (fn, pattern) => assert.throws(fn, (e) => !!e.status && pattern.test(e.message), String(pattern));
const YEAR = { year: 2025 };
const PERIOD = { from: '2025-01-01', to: '2025-12-31' };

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
after(async () => { stub.close(); await others.close(); closeDb(); });

let n = 0;
function flat({ start = '2025-01-01', end = null, clause = 'yes', limit = 10000, pct = 8, rent = [[50000, start]] } = {}) {
  n += 1;
  const property = make('property', { name: `WEG Beispiel ${n}` });
  const building = make('building', { property, street: 'Musterstraße', house_no: String(n), zip: '10115', city: 'Berlin' });
  const unit = make('unit', { building, unit_no: 'WE 1', kind: 'flat', finance_unit_key: `k-${n}` });
  const agreement = make('agreement', { utility_arrangement: 'prepayment', heating_arrangement: 'prepayment', start_on: start, ...(end ? { end_on: end } : {}), minor_repair_clause: clause, minor_repair_cents: limit, minor_repair_year_pct: pct,
    children: { agreement_unit: [{ unit }], agreement_party: [{ role: 'tenant_main', contact_ref: `C00000${n % 9}`, contact_label: 'Max Beispiel' }],
      term: [...rent.map(([amount_cents, valid_from]) => ({ kind: 'cold_rent', amount_cents, valid_from })), { kind: 'service_advance', amount_cents: 10000, valid_from: start }] } });
  make('cost_statement', { unit, period_from: '2025-01-01', period_to: '2025-12-31', source: 'weg', status: 'complete', children: { cost_item: [{ cost_type: 'water', amount_cents: 150000, total_cents: 1500000, key_share: 10, key_total: 100 }] } });
  return { unit, agreement, key: `k-${n}` };
}
let id = 0;
/** A row as GET /api/external/costs of BH Vorgänge answers it, with the details it does not say yet. */
const cost = (f, amount_cents, { booking_ref, case: caseNo, invoice_date, supplier_label, ...more } = {}) => { id += 1; return { id, description: `Armatur ${id}`, amount_cents, invoice_on: invoice_date === undefined ? '2025-05-10' : invoice_date,
  document_ref: `D0000${String(10 + id)}`, paid_by: 'owner', paid_on: '2025-05-20', tx_id: booking_ref === undefined ? id : booking_ref, work_kind: 'repair', location: 'unit', frequent_use: 'yes', issuer_label: supplier_label || `Firma ${id}`,
  case: { number: caseNo || `V00000${id}`, trade: '', units: [{ ref: f.key, label: f.key }] }, ...more }; };
const fetched = (f) => repairs.fetchCosts(resolve('agreement', f.agreement), PERIOD, me);
const assess = async (f) => (await fetched(f)).items.length ? repairs.overview(resolve('agreement', f.agreement), PERIOD, await fetched(f)).items : [];
const decide = async (f, items) => repairs.decide(f.agreement, { ...YEAR, items }, me, PERIOD, await fetched(f));

test('at the limit it is clear, one cent over and a limit of 0,00 € carry a risk, never cut; no lock by the clause', async () => {
  const f = flat({ pct: 20 });
  costs = [cost(f, 10000), cost(f, 10001), cost(f, 3000, { work_kind: 'replacement' }), cost(f, 3000, { frequent_use: undefined })];
  const [at, over, swap, unclear] = await assess(f);
  assert.deepEqual([at.rating, over.rating, swap.rating, unclear.rating], ['clear', 'risk', 'not_proposed', 'risk']);
  assert.equal(over.amount_cents, 10001);
  assert.match(over.hint, /Über der Einzelgrenze von 100,00 €/);
  assert.deepEqual([at.locked, over.locked, swap.locked], [[], [], []]);
  const zero = flat({ limit: 0 });
  costs = [cost(zero, 2000)];
  assert.match((await assess(zero))[0].hint, /Einzelgrenze im Vertrag ist 0,00 €/);
  const none = flat({ clause: 'unchecked' });
  costs = [cost(none, 2000)];
  const [p] = await assess(none);
  assert.deepEqual([p.rating, p.locked], ['risk', []]);
});

test('year limit: percent of the rent owed that year, with a rent change and a part year, over several repairs', async () => {
  const f = flat({ start: '2025-03-01', limit: 50000, rent: [[50000, '2025-03-01'], [60000, '2025-07-01']] });
  costs = [cost(f, 20000), cost(f, 24800, { invoice_date: '2025-08-01' }), cost(f, 100, { invoice_date: '2025-09-01' })];
  const list = await assess(f);
  assert.match(list[0].limit_way, /8 % von 5\.600,00 € Nettokaltmiete = 448,00 €/);
  assert.deepEqual(list.map((x) => x.rating), ['clear', 'clear', 'risk']);
});

test('hard locks: no invoice, not paid by us, outside the tenancy, already reimbursed', async () => {
  const f = flat({ end: '2025-06-30' });
  costs = [cost(f, 1000, { document_ref: null }), cost(f, 1000, { paid_on: null }), cost(f, 1000, { invoice_date: '2025-09-01' }), cost(f, 1000, { case: 'V000099' }), cost(f, -1000, { case: 'V000099' })];
  const list = await assess(f);
  assert.deepEqual(list.map((x) => x.locked[0]).sort(), ['Außerhalb der Mietzeit dieses Mieters', 'Keine Rechnung hinterlegt', 'Schaden schon erstattet (Versicherung oder Kaution)', 'Zahlung durch uns nicht belegt']);
  await assert.rejects(decide(f, [{ cost_ref: list[0].cost_ref, decision: 'accepted' }]), (e) => e.status === 409);
});

test('accepted repairs are a section of their own; released once, billed once, freed by a storno', async () => {
  const f = flat();
  costs = [cost(f, 8000), cost(f, 4000)];
  const before = utility.preview(f.agreement, YEAR, await fetched(f));
  assert.match(before.warnings.join(' '), /2 Reparaturvorschläge sind noch nicht entschieden/);
  const [a, b] = before.repairs.items;
  await decide(f, [{ cost_ref: a.cost_ref, decision: 'accepted' }, { cost_ref: b.cost_ref, decision: 'rejected', reason: 'Kulanz' }]);
  const p = utility.preview(f.agreement, YEAR, await fetched(f));
  assert.deepEqual([p.result_cents, p.repairs_cents, p.total_cents, p.repairs.open], [before.result_cents, 8000, before.result_cents + 8000, 0]);
  assert.ok(!/Alle Prüfungen|Risiko/.test(p.lines.find((l) => l.kind === 'repair').way), 'the internal hint is not part of the line');
  const draft = utility.saveDraft(f.agreement, YEAR, me, await fetched(f));
  const done = utility.release(draft.statement.number, { version: draft.statement.version, confirm_scheduled_prepayments: true, confirm_missing_costs: true, missing_costs_reason: 'Testfall ohne Heizkosten' }, me, await fetched(f));
  assert.equal(done.repairs_cents, 8000);
  await assert.rejects(decide(f, [{ cost_ref: a.cost_ref, decision: 'rejected' }]), (e) => /schon abgerechnet/.test(e.message));
  assert.ok((await assess(f))[0].locked.some((x) => /Schon abgerechnet/.test(x)));
  utility.cancel(done.statement.number, { version: done.statement.version, reason: 'Test' }, me);
  assert.deepEqual((await assess(f))[0].locked, []);
  // without service charges
  const alone = utility.preview(f.agreement, { ...YEAR, repairs_only: 1 });
  assert.deepEqual([alone.result_cents, alone.total_cents, alone.lines.map((l) => l.kind)], [null, 8000, ['repair']]);
});

test('an earlier tenant does not pay for a later repair', async () => {
  const f = flat({ end: '2025-04-30' });
  costs = [cost(f, 1000)];
  assert.match((await assess(f))[0].locked.join(' '), /Außerhalb der Mietzeit/);
});

test('without BH Vorgänge it says so, never that there are none', async () => {
  const f = flat();
  const url = process.env.BH_CASES_URL;
  process.env.BH_CASES_URL = 'http://127.0.0.1:1';
  const p = utility.preview(f.agreement, YEAR, await fetched(f));
  process.env.BH_CASES_URL = url;
  assert.equal(p.repairs.status, 'unavailable');
  assert.match(p.warnings.join(' '), /Reparaturen konnten nicht geprüft werden/);
});

test('a released statement is done with its receipt and can be handed to BH Versand once', async () => {
  const f = flat();
  costs = [cost(f, 8000)];
  await decide(f, [{ cost_ref: String(costs[0].id), decision: 'accepted' }]);
  const draft = utility.saveDraft(f.agreement, YEAR, me);
  await assert.rejects(letter.handOver(draft.statement.number, { version: draft.statement.version }, me), (e) => /freigegebene/.test(e.message));
  let s = utility.release(draft.statement.number, { version: draft.statement.version, confirm_scheduled_prepayments: true, confirm_missing_costs: true, missing_costs_reason: 'Testfall ohne Heizkosten' }, me).statement;
  refuses(() => delivery(s.number, { version: s.version, sent_on: today(), received_on: '2026-01-01' }, me), /nicht vor dem Versand/);
  s = delivery(s.number, { version: s.version, sent_on: '2026-02-01', sent_via: 'post' }, me);
  assert.equal(s.done, false);
  s = delivery(s.number, { version: s.version, received_on: '2026-02-03', document_ref: 'D000001', note: 'Schlüssel und Brief übergeben' }, me);
  assert.equal(s.delivery_note, 'Schlüssel und Brief übergeben');
  assert.deepEqual([s.done, s.objection_until], [true, '2027-02-03']);
  fx.equip(records, me, f);
  const handOver = (number, input) => letter.handOver(number, input, me);
  await assert.rejects(handOver(s.number, { version: s.version }), (e) => e.status === 409 && /Brief freigeben/.test(e.message));
  await letter.release(s.number, { previous: null, check: (await letter.preview(s.number, {}, me)).check }, me);
  const out = await handOver(s.number, { version: s.version });
  assert.equal(out.shipment, 'VS-0001');
  const [body] = fx.shipments;
  assert.deepEqual([body.kind, body.external_key, body.recipients.length], ['Nebenkostenabrechnung', `properties:${s.number}`, 1]);
  // the test image of the server has no pdftotext: there only the mail text is checked
  const pdf = fx.hasPdftotext ? fx.textOf(Buffer.from(body.files[0].base64, 'base64')) : '';
  if (fx.hasPdftotext) assert.match(pdf, /Reparaturkosten \(keine Betriebskosten, gesonderte Position\)[\s\S]*Gesamtbetrag/);
  assert.match(body.body, /Reparaturkosten[\s\S]*Gesamtbetrag/);
  for (const text of [body.body, pdf]) assert.ok(!/Risiko|Klar abrechenbar|Alle Prüfungen|Kleinreparaturklausel/.test(text));
  assert.equal((await handOver(s.number, { version: s.version })).duplicate, true);
  assert.equal(fx.shipments.length, 1);
});
