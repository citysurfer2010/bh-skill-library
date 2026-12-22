/** IBAN of a WEG account, movements on ended accounts, second settlement, archived house money. Invented data only. */
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpDir } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const records = require('../lib/records');
const db = require('../lib/db');
const { today, addDays } = require('../lib/dates');
after(() => db.closeDb());

const me = { email: 'erika@beispiel.de', role: 'admin', via: 'web' };
const make = (object, body, user = me) => records.create(object, body, user).number;
const change = (object, ref, body, user = me) => records.update(object, ref, { ...body, version: records.get(object, ref).version }, user);
const refuses = (fn, pattern) => assert.throws(fn, (e) => !!e.status && pattern.test(e.message), String(pattern));
const iban = (k) => { const b = `37040044${String(k).padStart(10, '0')}`; return `DE${String(98n - (BigInt(`${b}131400`) % 97n)).padStart(2, '0')}${b}`; };
let k = 0;
const account = (more = {}) => { k += 1; return make('bank_account', { holder: 'Erika Mustermann', label: `Konto ${k}`, iban: iban(k), valid_from: '2015-01-01', ...more }); };
const newIban = () => { k += 1; return iban(k); };
let n = 0;
function place() {
  n += 1;
  const property = make('property', { name: `WEG Beispiel ${n}` });
  const building = make('building', { property, street: 'Musterstraße', house_no: String(n) });
  return { property, unit: make('unit', { building, unit_no: 'WE 1', kind: 'flat' }) };
}
const wegAccount = (property, more = {}) => account({ kind: 'weg', weg_property: property, weg_purpose: 'house_money', ...more });
const CONFIRMED = { phone_confirmed_on: '2025-01-01', phone_confirmed_by: 'Erika' };

test('B6 a typo is corrected only while the WEG account is unused and unconfirmed', () => {
  const fresh = wegAccount(place().property);
  assert.ok(change('bank_account', fresh, { iban: newIban() }).iban);
  const confirmed = wegAccount(place().property, CONFIRMED);
  for (const user of [me, { ...me, via: 'api' }]) refuses(() => change('bank_account', confirmed, { iban: newIban() }, user), /neues anlegen/);
  refuses(() => change('bank_account', confirmed, { kind: 'current', weg_property: '', weg_purpose: '' }), /neues anlegen/);
  const f = place();
  const paid = wegAccount(f.property);
  const pay = account();
  make('charge', { unit: f.unit, kind: 'house_money', amount_cents: 100, valid_from: '2025-01-01' , status: 'resolved', resolved_on: '2024-12-01', document_ref: 'D000001' });
  const contract = db.one("SELECT number FROM contract WHERE subtype = 'house_money' ORDER BY id DESC").number;
  make('standing_order', { contract, method: 'standing_order', pay_account: pay, amount_cents: 100, interval: 'monthly', valid_from: '2025-01-01' });
  refuses(() => change('bank_account', paid, { iban: newIban() }), /neues anlegen/);
});

test('B6 every change of an IBAN removes the phone confirmation', () => {
  const current = account(CONFIRMED);
  const out = change('bank_account', current, { iban: newIban() });
  assert.deepEqual([out.phone_confirmed_on, out.phone_confirmed_by], [null, null]);
});

function deposit(planned) {
  const { unit } = place();
  const agreement = make('agreement', { utility_arrangement: 'flat_rate', heating_arrangement: 'flat_rate', start_on: '2024-01-01',
    children: { agreement_unit: [{ unit }], term: [{ kind: 'cold_rent', amount_cents: 50000, valid_from: '2024-01-01' }] } });
  return { agreement, unit, number: make('deposit', { agreement, kind: 'cash', target_cents: 150000, ...(planned ? { bank_account: planned } : {}) }) };
}
const move = (d, kind, amount_cents, booked_on, more = {}) => make('deposit_movement', { deposit: d.number, kind, amount_cents, booked_on, ...more });
const texts = (object, ref) => records.get(object, ref).notices.map((x) => x.text).join(' ');

test('S8 no movement on an account that had ended on the day of the booking', () => {
  const ended = account({ kind: 'deposit', valid_to: '2025-01-31' });
  const d = deposit(ended);
  refuses(() => move(d, 'payment', 1000, '2025-02-01'), /am Buchungstag/);
  move(d, 'payment', 1000, '2025-01-31');
  refuses(() => move(d, 'refund', 500, '2025-03-01', { from_account: ended }), /am Buchungstag/);
  assert.match(texts('deposit', d.number), /beendet/);
  const late = account({ kind: 'deposit', valid_from: '2025-06-01' });
  refuses(() => move(d, 'payment', 1000, '2025-03-01', { to_account: late }), /am Buchungstag/);
  const guessed = account({ kind: 'deposit', valid_from: '2025-06-01', valid_from_estimated: true });
  const e = deposit(guessed);
  move(e, 'payment', 1000, '2025-03-01');
  assert.match(texts('deposit', e.number), /geschätzt/);
});

test('S8 no valid rent account is a hint', () => {
  const d = deposit();
  assert.match(texts('agreement', d.agreement), /[Kk]ein gültiges Mietkonto/);
  make('account_assignment', { bank_account: account(), unit: d.unit, purpose: 'rent' });
  assert.ok(!/Mietkonto/.test(texts('agreement', d.agreement)));
});

test('S10 no second settlement while the first payout is neither booked nor reversed', () => {
  const to = account({ kind: 'deposit' });
  const d = deposit(to);
  move(d, 'payment', 150000, '2024-01-05');
  const settle = () => make('deposit_settlement', { deposit: d.number, settled_on: today() });
  const first = settle();
  refuses(settle, new RegExp(`${first}.*(buchen|stornieren)`));
  move(d, 'refund', 150000, today(), { from_account: to });
  assert.ok(settle());
  const e = deposit(to);
  move(e, 'payment', 150000, '2024-01-05');
  const other = make('deposit_settlement', { deposit: e.number, settled_on: today() });
  require('../lib/deposits').reverseSettlement(other, { note: 'falsch' }, me);
  assert.ok(make('deposit_settlement', { deposit: e.number, settled_on: today() }));
});

test('an archived version of house money makes no active contract in the upgrade', () => {
  db.closeDb();
  const { DB_PATH } = require('../lib/config');
  for (const f of [DB_PATH, `${DB_PATH}-wal`, `${DB_PATH}-shm`]) fs.rmSync(f, { force: true });
  const conn = new DatabaseSync(DB_PATH);
  conn.exec(fs.readFileSync(path.join(__dirname, 'fixtures', 'schema-v4.sql'), 'utf8'));
  conn.exec("UPDATE charge SET archived_at = '2026-01-01T00:00:00Z'");
  conn.close();
  const made = db.all("SELECT archived_at FROM contract WHERE subtype = 'house_money'");
  assert.ok(made.length && made.every((c) => c.archived_at));
});
