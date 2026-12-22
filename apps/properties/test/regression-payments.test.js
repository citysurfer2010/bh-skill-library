/** Running payments: receivers, retroactive resolutions, joint bookings, returns, missing version. Invented data only. */
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
process.env.BH_ACT_AS_FILE = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(process.env.BH_ACT_AS_FILE, 'geheim-'.padEnd(48, 'x'));
const records = require('../lib/records');
const payments = require('../lib/payments');
const weg = require('../lib/weg');
const { today, addDays, addMonths } = require('../lib/dates');
const { closeDb } = require('../lib/db');

const me = { email: 'erika@beispiel.de', role: 'admin', via: 'web' };
const make = (object, body, user = me) => records.create(object, body, user).number;
const change = (object, ref, body, user = me) => records.update(object, ref, { ...body, version: records.get(object, ref).version }, user);
const year = Number(today().slice(0, 4));
const iban = (k) => { const b = `37040044${String(k).padStart(10, '0')}`; return `DE${String(98n - (BigInt(`${b}131400`) % 97n)).padStart(2, '0')}${b}`; };
let k = 0;
const account = (more = {}) => { k += 1; return { number: make('bank_account', { holder: 'Erika Mustermann', label: `Konto ${k}`, iban: iban(k), valid_from: '2015-01-01', ...more }), iban: iban(k) }; };

const bookings = new Map();
const stub = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ items: bookings.get(new URL(req.url, 'http://x').searchParams.get('iban')) || [] }));
});
before(() => new Promise((r) => stub.listen(0, '127.0.0.1', () => { process.env.BH_FINANCE_URL = `http://127.0.0.1:${stub.address().port}`; r(); })));
after(() => { stub.close(); closeDb(); });

let n = 0;
function flat() {
  n += 1;
  const property = make('property', { name: `WEG Beispiel ${n}` });
  const building = make('building', { property, street: 'Musterstraße', house_no: String(n) });
  return { property, unit: make('unit', { building, unit_no: 'WE 1', kind: 'flat' }) };
}
const wegAccount = (property) => account({ kind: 'weg', weg_property: property, weg_purpose: 'house_money' });
const charge = (unit, amount_cents, valid_from, resolved_on, more = {}) => make('charge', { unit, kind: 'house_money', amount_cents, valid_from, resolved_on, status: 'resolved', document_ref: 'D000001', ...more });
const row = async (unit) => (await payments.load(me)).rows.find((r) => r.obligations.some((o) => o.unit === unit));
const contractOf = async (unit) => (await row(unit)).obligations.find((o) => o.unit === unit).number;
const order = (contract, pay, amount_cents, more = {}) => make('standing_order', { contract, method: 'standing_order', pay_account: pay.number, amount_cents, interval: 'monthly', execution_day: 1, valid_from: `${year - 2}-01-01`, ...more });
const codes = (r) => r.notices.map((x) => x.code);
const text = (r) => r.notices.map((x) => x.text).join(' ');

test('B5 a new account is pointed out for a joint order too; different receivers get their own hint', async () => {
  const [a, b, c] = [flat(), flat(), flat()];
  const one_ = wegAccount(a.property);
  const second = make('unit', { building: records.get('unit', a.unit).building, unit_no: 'WE 2', kind: 'flat' });
  const pay = account();
  for (const u of [a.unit, second]) charge(u, 10000, `${year - 2}-01-01`, `${year - 3}-12-01`);
  order(await contractOf(a.unit), pay, 20000, { payee_account: one_.number, children: { standing_order_item: [{ contract: await contractOf(second) }] } });
  assert.ok(!codes(await row(a.unit)).includes('adjust_payee'));
  weg.change(a.property, { from: addDays(today(), -10), iban: iban(900) }, me);
  const r = await row(a.unit);
  assert.ok(codes(r).includes('adjust_payee') && r.adjust);
  for (const f of [b, c]) { wegAccount(f.property); charge(f.unit, 10000, `${year - 2}-01-01`, `${year - 3}-12-01`); }
  order(await contractOf(b.unit), pay, 20000, { children: { standing_order_item: [{ contract: await contractOf(c.unit) }] } });
  const split = await row(b.unit);
  assert.ok(codes(split).includes('payee_split') && split.adjust);
  assert.match(text(split), /verschiedenen Empfängerkonten/);
});

async function retro(orderedFrom) {
  const f = flat(); const pay = account();
  charge(f.unit, 30000, `${year - 2}-01-01`, `${year - 3}-12-01`);
  const contract = await contractOf(f.unit);
  const first = order(contract, pay, 30000);
  const late = charge(f.unit, 33000, `${year - 1}-01-01`, `${year - 1}-07-15`, { valid_to: `${year - 1}-12-31` });
  if (orderedFrom) payments.confirm(first, { version: records.get('standing_order', first).version, changed_on: today(), amount_cents: 33000, valid_from: orderedFrom }, me);
  return { ...f, late, row: await row(f.unit) };
}
const retroOf = (r) => r.notices.filter((x) => x.code === 'retroactive');

test('S2 one number: what was owed minus what the order paid, month by month', async () => {
  const open = await retro(null);
  assert.deepEqual([open.row.retroactive.amount_cents, retroOf(open.row).length], [36000, 1]);
  assert.match(retroOf(open.row)[0].text, /360,00 €/);
  assert.ok(!/fehlen/.test(text(open.row)), 'no second number beside it');
  assert.equal(records.get('charge', open.late).retroactive.amount_cents, 36000);
  const adjusted = await retro(`${year - 1}-10-01`);
  assert.equal(adjusted.row.retroactive.amount_cents, 27000);
});

test('S2 a missed payment and the back payment are one amount, nothing twice', async () => {
  const f = flat(); const pay = account(); const to = wegAccount(f.property);
  charge(f.unit, 30000, `${year - 2}-01-01`, `${year - 3}-12-01`);
  order(await contractOf(f.unit), pay, 30000, { payee_account: to.number });
  charge(f.unit, 33000, `${year - 1}-01-01`, `${year - 1}-07-15`, { valid_to: `${year - 1}-12-31` });
  bookings.set(pay.iban, []);
  const r = await row(f.unit);
  assert.deepEqual([r.due_now.increase_cents, r.due_now.missing_cents, r.due_now.total_cents, r.due_now.missing_on.length], [36000, 30000, 66000, 1]);
  assert.ok(codes(r).includes('booking_missing'), 'the check itself stays');
  assert.doesNotMatch(text(r), /geschuldet minus/);
  // with the money booked only the back payment is left
  bookings.set(pay.iban, [{ account: pay.iban, booked_on: r.due_now.missing_on[0], amount_cents: -30000, iban: to.iban }]);
  assert.deepEqual((await row(f.unit)).due_now, { total_cents: 36000, increase_cents: 36000, missing_cents: 0, missing_on: [] });
});

test('the list begins with what needs a hand', async () => {
  const { rows } = await payments.load(me);
  const need = rows.map((r) => [!!r.retroactive, r.adjust, r.mismatch, r.no_order, true].indexOf(true));
  assert.ok(new Set(need).size > 1);
  assert.deepEqual(need, [...need].sort((a, b) => a - b));
});

test('S2 done is said by a person at the browser', async () => {
  const f = await retro(null);
  const done = (user) => change('charge', f.late, { retro_settled_on: today() }, user);
  assert.throws(() => done({ ...me, via: 'api' }), (e) => e.status === 403);
  assert.throws(() => change('charge', f.late, { retro_settled_on: addDays(today(), 1) }), /nicht in der Zukunft/);
  done(me);
  const r = await row(f.unit);
  assert.ok(!r || (!retroOf(r).length && !r.retroactive));
  assert.equal(records.get('charge', f.late).retroactive, null);
});

test('S3 orders to one receiver are matched together, each booking once', async () => {
  const month = `${today().slice(0, 7)}-01`;
  const months = [1, 0].map((m) => addMonths(month, -m));
  async function pair(x, y, booked) {
    const f = flat(); const to = wegAccount(f.property); const pay = account();
    const second = make('unit', { building: records.get('unit', f.unit).building, unit_no: 'WE 2', kind: 'flat' });
    for (const [u, amount] of [[f.unit, x], [second, y]]) { charge(u, amount, `${year - 2}-01-01`, `${year - 3}-12-01`); order(await contractOf(u), pay, amount, { payee_account: to.number }); }
    bookings.set(pay.iban, booked.flatMap(([m, amount]) => ({ booked_on: months[m], amount_cents: -amount, iban: to.iban })));
    return [await row(f.unit), await row(second)];
  }
  const fine = await pair(30000, 20000, [[0, 30000], [0, 20000], [1, 30000], [1, 20000]]);
  assert.deepEqual(fine.flatMap(codes).filter((c) => c.startsWith('booking_')), []);
  // days after the due day, else nothing counts as missing yet
  if (Number(today().slice(8)) > 5) {
    const short = await pair(30000, 30000, [[0, 30000], [0, 30000], [1, 30000]]);
    assert.deepEqual(short.flatMap(codes).filter((c) => c.startsWith('booking_')), ['booking_missing']);
  }
});

test('S4 money that came back without an IBAN is possibly returned', async () => {
  const f = flat(); const to = wegAccount(f.property); const pay = account();
  charge(f.unit, 30000, `${year - 2}-01-01`, `${year - 3}-12-01`);
  order(await contractOf(f.unit), pay, 30000, { payee_account: to.number });
  const day = addDays(today(), -20);
  bookings.set(pay.iban, [{ booked_on: day, amount_cents: -30000, iban: to.iban }, { booked_on: addDays(day, 2), amount_cents: 30000, iban: null }]);
  const r = await row(f.unit);
  assert.ok(codes(r).includes('booking_maybe_returned') && r.mismatch);
  assert.match(text(r), /[Mm]öglicherweise zurück/);
});

test('S11 a house money contract without a valid version says from when', async () => {
  const f = flat();
  charge(f.unit, 30000, `${year - 1}-01-01`, `${year - 2}-12-01`, { valid_to: `${year - 1}-12-31` });
  const r = await row(f.unit);
  assert.ok(codes(r).includes('no_version'));
  assert.match(text(r), new RegExp(`Keine gültige Fassung ab 01\\.01\\.${year}`));
});

test('S8 an own account of an order that ends is pointed out', async () => {
  const f = flat(); const pay = account();
  charge(f.unit, 30000, `${year - 2}-01-01`, `${year - 3}-12-01`);
  order(await contractOf(f.unit), pay, 30000);
  change('bank_account', pay.number, { valid_to: addDays(today(), 30) });
  const r = await row(f.unit);
  assert.ok(codes(r).includes('pay_account_ends') && r.adjust);
});
