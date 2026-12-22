/** House money, resolutions, the WEG account by day, standing orders and running payments. Invented data only. */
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
const tool = { ...me, via: 'api' };
const make = (object, body, user = me) => records.create(object, body, user);
const change = (object, ref, body, user = me) => records.update(object, ref, { ...body, version: records.get(object, ref).version }, user);
const refuses = (fn, pattern) => assert.throws(fn, (e) => !!e.status && pattern.test(e.message), String(pattern));
const year = Number(today().slice(0, 4));
const RESOLVED = { status: 'resolved', document_ref: 'D000001' };
const IBAN = { pay: 'DE89370400440532013000', weg: 'DE02120300000000202051', next: 'DE02500105170137075030', other: 'DE02100500000054540402' };

// bookings per account that pays; the others cannot be read
const bookings = new Map();
const stub = http.createServer((req, res) => {
  const items = bookings.get(new URL(req.url, 'http://x').searchParams.get('iban'));
  res.writeHead(items ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(items ? { items } : { error: 'nicht da' }));
});
let n = 0;
before(() => new Promise((r) => stub.listen(0, '127.0.0.1', () => { process.env.BH_FINANCE_URL = `http://127.0.0.1:${stub.address().port}`; r(); })));
after(() => { stub.close(); closeDb(); });

/** A property with one flat. */
function flat() {
  n += 1;
  const property = make('property', { name: `WEG Beispiel ${n}`, weg_name: `WEG Musterstraße ${n}` }).number;
  const building = make('building', { property, street: 'Musterstraße', house_no: String(n) }).number;
  return { property, building, unit: make('unit', { building, unit_no: 'WE 1', kind: 'flat' }).number };
}
const account = (iban, more = {}) => make('bank_account', { holder: 'Erika Mustermann', label: `Konto ${iban.slice(-4)}`, iban, valid_from: '2015-01-01', ...more }).number;
const row = async (unit) => (await payments.load(me)).rows.find((r) => r.obligations.some((o) => o.unit === unit));
const codes = (r) => r.notices.map((x) => x.code);
const text = (r) => r.notices.map((x) => x.text).join(' ');

test('a draft of the business plan is a preview only; resolved needs date and minutes', async () => {
  const f = flat();
  make('charge', { unit: f.unit, kind: 'house_money', amount_cents: 20000, valid_from: `${year - 1}-01-01`, resolved_on: `${year - 2}-12-01`, ...RESOLVED });
  refuses(() => make('charge', { unit: f.unit, kind: 'house_money', amount_cents: 25000, valid_from: `${year}-01-01`, status: 'resolved' }), /Beschlussdatum und Protokoll/);
  const draft = make('charge', { unit: f.unit, kind: 'house_money', amount_cents: 25000, valid_from: `${year}-01-01`, status: 'draft' }).number;
  const r = await row(f.unit);
  assert.equal(r.month_cents, 20000);
  assert.match(text(r), /Voraussichtlich 250,00 € ab .*Beschluss fehlt/);
  // resolved later than it counts from: the months already due are one payment beside the new amount
  change('charge', draft, { status: 'resolved', resolved_on: `${year}-03-15`, document_ref: 'D000002' });
  const retro = records.get('charge', draft).retroactive;
  assert.deepEqual([retro.months, retro.amount_cents], [3, 15000]);
  assert.equal((await row(f.unit)).month_cents, 25000);
  refuses(() => change('charge', draft, { status: 'draft' }), /nicht wieder zur Vorlage/);
});

test('statement of the owners: the balance counts, not the peak', () => {
  for (const [peak, paid, balance] of [[-28787, 33038, 4251], [-47231, -26892, -74123]]) {
    const f = flat();
    const s = make('cost_statement', { unit: f.unit, period_from: '2025-01-01', period_to: '2025-12-31', source: 'weg', status: 'complete', peak_cents: peak, paid_difference_cents: paid, resolved_on: '2026-05-01' });
    assert.equal(s.balance_cents, balance);
    assert.equal(s.expected_payment_cents, balance);
  }
  refuses(() => make('cost_statement', { unit: flat().unit, period_from: '2025-01-01', period_to: '2025-12-31', source: 'weg', status: 'complete', peak_cents: 1, paid_difference_cents: 1, balance_cents: 5 }), /Abrechnungsspitze plus/);
});

test('WEG account: one per purpose and day, chosen by the day of the payment; a change keeps the history', () => {
  const f = flat();
  refuses(() => make('bank_account', { holder: 'WEG', label: 'x', iban: IBAN.weg, kind: 'weg', valid_from: '2020-01-01' }), /Liegenschaft \(WEG\) und Zweck/);
  refuses(() => make('bank_account', { holder: 'WEG', label: 'x', iban: IBAN.weg }), /Gültig ab: fehlt/);
  account(IBAN.weg, { kind: 'weg', weg_property: f.property, weg_purpose: 'house_money', valid_from: '2020-01-01' });
  refuses(() => account(IBAN.next, { kind: 'weg', weg_property: f.property, weg_purpose: 'house_money', valid_from: '2024-01-01' }), /schon ein Konto für Hausgeld: BA-/);
  const done = weg.change(f.property, { from: `${year}-01-01`, manager_ref: 'C000008', manager_label: 'Beispiel Hausverwaltung', iban: IBAN.next }, me);
  assert.match(done.notices.map((x) => x.text).join(' '), /telefonisch bestätigen/);
  const on = (day) => weg.unitAccount(f.unit, { on: day }).account.iban;
  assert.deepEqual([on(`${year - 1}-12-31`), on(`${year}-01-01`)], [IBAN.weg, IBAN.next]);
  // a back payment for last year goes to the account of the day it is paid
  const s = make('cost_statement', { unit: f.unit, period_from: `${year - 1}-01-01`, period_to: `${year - 1}-12-31`, source: 'weg', status: 'complete', peak_cents: 100, paid_difference_cents: 0, resolved_on: today() });
  assert.equal(records.get('bank_account', s.weg_account).iban.replace(/ /g, ''), IBAN.next);
  // a gap between two accounts is pointed out, not refused
  const g = flat();
  account(IBAN.other, { kind: 'weg', weg_property: g.property, weg_purpose: 'house_money', valid_from: '2020-01-01', valid_to: '2020-12-31' });
  const later = account('DE75512108001245126199', { kind: 'weg', weg_property: g.property, weg_purpose: 'house_money', valid_from: '2022-01-01' });
  assert.ok(records.get('bank_account', later).notices.some((x) => x.code === 'account_gap'));
  refuses(() => change('bank_account', later, { phone_confirmed_on: today() }, tool), /nur ein Mensch/);
});

test('standing order: adjust hint until a person confirms the change at the bank; direct debit needs nothing', async () => {
  const f = flat();
  const pay = account('DE12500105170648489890');
  const to = account('DE27100777770209299700', { kind: 'weg', weg_property: f.property, weg_purpose: 'house_money' });
  make('charge', { unit: f.unit, kind: 'house_money', amount_cents: 26500, valid_from: `${year - 1}-01-01`, resolved_on: `${year - 2}-12-01`, ...RESOLVED });
  assert.ok((await row(f.unit)).no_order);
  const house = (await row(f.unit)).obligations[0].number;
  const order = make('standing_order', { contract: house, method: 'standing_order', pay_account: pay, payee_account: to, amount_cents: 26500, interval: 'monthly', execution_day: 3, valid_from: `${year - 1}-01-01` });
  assert.equal((await row(f.unit)).notices.length, 0);
  make('charge', { unit: f.unit, kind: 'reserve', amount_cents: 6800, valid_from: `${year}-01-01`, resolved_on: `${year - 1}-12-01`, ...RESOLVED });
  let r = await row(f.unit);
  assert.ok(r.adjust);
  assert.match(text(r), new RegExp(`Dauerauftrag anpassen: von 265,00 € auf 333,00 € ab 01\\.01\\.${year}`));
  refuses(() => change('standing_order', order.number, { amount_cents: 33300 }), /neue Fassung/);
  refuses(() => make('standing_order', { contract: house, method: 'standing_order', pay_account: pay, amount_cents: 33300, interval: 'monthly', valid_from: today(), confirmed_on: today() }, tool), /nur ein Mensch/);
  // the bank is not read for this account: said, never „nothing wrong“
  assert.equal((await payments.load(me)).bookings_checked, false);
  const next = payments.confirm(order.number, { version: order.version, changed_on: today(), amount_cents: 33300, valid_from: today() }, me);
  assert.equal(next.confirmed_on, today());
  r = await row(f.unit);
  assert.deepEqual([r.adjust, r.orders.length, r.orders[0].amount_cents], [false, 1, 33300]);
  // direct debit: only information
  const g = flat();
  const c = make('contract', { unit: g.unit, type: 'power', title: 'Strom', cost_cents: 5000, interval: 'monthly', payment_method: 'direct_debit' }).number;
  const debit = await row(g.unit);
  assert.deepEqual([debit.no_order, codes(debit), debit.year_cents], [false, ['direct_debit'], 60000]);
  assert.ok(c);
});

test('two flats paid by one order: the sums are compared; an order without obligation is pointed out', async () => {
  const [a, b] = [flat(), flat()];
  const pay = account('DE68210501700012345678');
  for (const f of [a, b]) make('charge', { unit: f.unit, kind: 'house_money', amount_cents: 10000, valid_from: `${year - 1}-01-01`, resolved_on: `${year - 2}-12-01`, ...RESOLVED });
  const [ca, cb] = [(await row(a.unit)).obligations[0].number, (await row(b.unit)).obligations[0].number];
  make('standing_order', { contract: ca, method: 'standing_order', pay_account: pay, amount_cents: 20000, interval: 'monthly', valid_from: `${year - 1}-01-01`, children: { standing_order_item: [{ contract: cb }] } });
  const r = await row(a.unit);
  assert.deepEqual([r.obligations.length, r.month_cents, r.adjust, r.no_order], [2, 20000, false, false]);
  make('standing_order', { method: 'standing_order', pay_account: pay, amount_cents: 4200, interval: 'monthly', valid_from: `${year - 1}-01-01` });
  const loose = (await payments.load(me)).rows.find((x) => !x.obligations.length);
  assert.deepEqual([codes(loose).includes('no_obligation'), loose.mismatch], [true, true]);
});

test('bookings: other amount, missing and returned payment; repeated payments become a proposal', async () => {
  const f = flat();
  const pay = account('DE91100000000123456789');
  const to = account('DE21700519950000007229');
  make('charge', { unit: f.unit, kind: 'house_money', amount_cents: 10000, valid_from: `${year - 1}-01-01`, resolved_on: `${year - 2}-12-01`, ...RESOLVED });
  const house = (await row(f.unit)).obligations[0].number;
  change('contract', house, { pay_account: pay });
  make('standing_order', { contract: house, method: 'standing_order', pay_account: pay, payee_account: to, amount_cents: 10000, interval: 'monthly', execution_day: 1, valid_from: `${year - 1}-01-01` });
  const iban = 'DE21700519950000007229';
  const day = addDays(today(), -40);
  bookings.set('DE91100000000123456789', [{ booked_on: day, amount_cents: -9000, iban, counterparty: 'WEG' }, { booked_on: addDays(day, 3), amount_cents: 9000, iban, counterparty: 'WEG' },
    ...[1, 2, 3].map((m) => ({ booked_on: addMonths(today(), -m), amount_cents: -1500, iban: IBAN.other, counterparty: 'Beispielwerke' }))]);
  const r = await row(f.unit);
  assert.deepEqual(['booking_differs', 'booking_missing', 'booking_returned'].filter((c) => codes(r).includes(c)), ['booking_differs', 'booking_missing', 'booking_returned']);
  assert.ok(r.mismatch);
  const out = await payments.load(me);
  assert.deepEqual(out.suggestions.map((s) => [s.iban, s.amount_cents, s.interval, s.count]), [[IBAN.other, 1500, 'monthly', 3]]);
  // a WEG account seen in the bookings is a proposal; another IBAN than the stored one asks for a call
  account('DE02300209000106531065', { kind: 'weg', weg_property: f.property, weg_purpose: 'house_money' });
  bookings.set('DE91100000000123456789', [{ booked_on: addDays(today(), -20), amount_cents: -10000, iban: IBAN.next, counterparty: 'WEG Musterstraße', text: 'Hausgeld WE 1' }]);
  const seen = await weg.suggestion(f.unit, { suggest: 'true' }, me);
  assert.equal(seen.suggestion.iban, IBAN.next);
  assert.match(seen.notices.map((x) => x.text).join(' '), /Bankverbindung geändert, bitte telefonisch bestätigen/);
  assert.match(seen.suggestion.warning, /^Neue IBAN seit .*anrufen\.$/);
  // taking it over stores the call with the account, and only a person at the browser can say it
  const change_ = { from: addDays(today(), -20), iban: 'DE02100100100006820101', phone_confirmed_on: today(), phone_confirmed_by: 'Frau Beispiel' };
  assert.throws(() => weg.change(f.property, change_, { ...me, via: 'api' }), (e) => e.status === 403);
  const stored = weg.change(f.property, change_, me).account;
  assert.deepEqual([stored.phone_confirmed_on, stored.phone_confirmed_by], [today(), 'Frau Beispiel']);
});
