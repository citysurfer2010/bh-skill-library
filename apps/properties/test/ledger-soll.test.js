'use strict';
/** Sollstellung: months, days, due dates, a second run, retroactive changes, start of the ledger with an opening balance. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const x = require('./ledger-fixtures');
const cal = require('../lib/ledger-calendar');
const settings = require('../lib/ledger-account-settings');
const view = require('../lib/ledger-view');
const run = require('../lib/ledger-run');

before(x.startBank);
after(x.stopBank);
const months = (s) => Object.fromEntries([...new Set(s.items.map((i) => i.month))].sort().map((m) => [m, s.items.filter((i) => i.month === m).reduce((sum, i) => sum + i.amount_cents, 0)]));

test('fällig am dritten Werktag: Neujahr, Ostern, 1. Mai; Samstag zählt nicht; Beginn mitten im Monat', () => {
  assert.equal(cal.thirdWorkingDay('2026-01'), '2026-01-06');
  assert.equal(cal.thirdWorkingDay('2027-01'), '2027-01-06');
  assert.equal(cal.thirdWorkingDay('2026-04'), '2026-04-07');
  assert.equal(cal.thirdWorkingDay('2026-05'), '2026-05-06');
  assert.equal(cal.thirdWorkingDay('2025-03'), '2025-03-05');
  assert.equal(cal.thirdWorkingDay('2026-10'), '2026-10-05');
  assert.equal(cal.dueDay('2025-03', '2025-03-17'), '2025-03-17');
  assert.equal(cal.dueDay('2025-03', '2025-03-02'), '2025-03-05');
  assert.equal(cal.dueDay('2025-04', '2025-03-17'), '2025-04-03');
});

test('Monatswechsel: am 1. kommt der neue Monat, nie ein künftiger; verpasste werden nachgeholt, ein zweiter Lauf bucht nichts', () => {
  const t = x.tenancy({ end: null });
  assert.equal(x.sollstellung(t, '2025-01-31').created, 3);
  assert.equal(x.sollstellung(t, '2025-02-01').created, 3);
  assert.equal(x.sollstellung(t, '2025-05-10').created, 9);
  assert.deepEqual(x.sollstellung(t, '2025-05-10'), { created: 0, reversed: 0 });
  assert.deepEqual(Object.keys(months(x.state(t))), ['2025-01', '2025-02', '2025-03', '2025-04', '2025-05']);
  const cold = x.state(t).items.find((i) => i.kind === 'cold_rent' && i.month === '2025-02');
  assert.equal(cold.amount_cents, 70000);
  assert.equal(cold.due_on, '2025-02-05');
  assert.match(cold.term_refs, /RT-/);
  // the database refuses a second live row of the same month, whoever asks
  assert.throws(() => x.db.run('INSERT INTO ledger_item (agreement, class, kind, month, date, due_on, amount_cents, source, text, slot, created_by, created_at) SELECT agreement, class, kind, month, date, due_on, amount_cents, source, text, slot, created_by, created_at FROM ledger_item WHERE id = ?', cold.id), /LEDGER_TWICE/);
  assert.throws(() => x.db.run('UPDATE ledger_item SET amount_cents = 1 WHERE id = ?', cold.id), /LEDGER_FROZEN/);
  assert.throws(() => x.db.run('DELETE FROM ledger_item WHERE id = ?', cold.id), /LEDGER_FROZEN/);
});

test('Ein- und Auszug mitten im Monat und Februar tagesgenau', () => {
  const t = x.tenancy({ start: '2025-01-16', end: '2025-02-14', cold: 56000, service: 0, heating: 0 });
  x.sollstellung(t);
  assert.deepEqual(months(x.state(t)), { '2025-01': 28903, '2025-02': 28000 });
  const [jan, feb] = x.state(t).items;
  assert.deepEqual([jan.share_days, jan.month_days, jan.due_on], [16, 31, '2025-01-16']);
  assert.deepEqual([feb.share_days, feb.month_days], [14, 28]);
});

test('Staffel ab Monatsmitte und ab Monatsersten', () => {
  const t = x.tenancy({ terms: [{ kind: 'cold_rent', amount_cents: 60000, valid_from: '2025-01-01', valid_to: '2025-02-14' }] });
  x.make('term', { agreement: t.number, kind: 'cold_rent', amount_cents: 66000, valid_from: '2025-02-15', valid_to: '2025-02-28', reason: 'step' });
  x.make('term', { agreement: t.number, kind: 'cold_rent', amount_cents: 70000, valid_from: '2025-03-01', reason: 'step' });
  x.sollstellung(t);
  assert.deepEqual(months(x.state(t)), { '2025-01': 60000, '2025-02': 63000, '2025-03': 70000 });
});

test('Mietminderung als Vertragsposition ist eine eigene negative Zeile; Entwurf und Archiviertes bekommen nichts', () => {
  const t = x.tenancy({ terms: [{ kind: 'cold_rent', amount_cents: 60000, valid_from: '2025-01-01' }, { kind: 'reduction', amount_cents: 6000, valid_from: '2025-02-01', valid_to: '2025-02-28' }] });
  x.sollstellung(t);
  assert.deepEqual(x.state(t).items.filter((i) => i.month === '2025-02').map((i) => [i.class, i.amount_cents]).sort((a, b) => a[1] - b[1]), [['credit', -6000], ['claim', 60000]]);
  const draft = x.tenancy({ draft: true });
  assert.equal(x.sollstellung(draft).created, 0);
});

test('rückwirkende Änderung: Gegenbuchung und neue Zeile, die Zahlung wandert mit, der Rest wird frei', async () => {
  const t = x.tenancy({ start: '2025-01-01', end: '2025-01-31', cold: 70000, service: 0, heating: 0 });
  x.sollstellung(t);
  x.pay(t, '2025-01-02', 70000);
  await x.fetch();
  assert.equal(x.state(t).balance, 0);
  const term = x.db.one('SELECT number FROM term WHERE agreement = ?', t.row().id).number;
  x.change('term', term, { amount_cents: 65000 });
  assert.deepEqual(x.sollstellung(t), { created: 1, reversed: 1 });
  let s = x.state(t);
  assert.deepEqual([s.balance, s.unapplied, s.items.length], [-5000, 5000, 1]);
  x.change('term', term, { amount_cents: 75000 });
  x.sollstellung(t);
  s = x.state(t);
  assert.deepEqual([s.balance, s.unapplied, s.open[0].open], [5000, 0, 5000]);
  // the account hides the reversed pair unless asked, the balance is the same
  assert.equal(view.account(t.number).entries.length, 2);
  const all = view.account(t.number, { include_reversed: 1 }).entries;
  assert.equal(all.length, 6);
  assert.equal(all.filter((e) => e.reversal).length, 2);
  assert.equal(all.at(-1).balance_cents, 5000);
  assert.match(all.find((e) => e.reversal).reason, /Neu berechnet/);
  // the end moved before the start of a month: what was booked is taken back
  x.change('agreement', t.number, { end_on: '2025-01-15' });
  x.sollstellung(t);
  assert.ok(x.state(t).balance < 0);
});

test('Buchungsbeginn und Anfangssaldo: Monate davor fallen weg, der Saldo ist fällig und zuerst getilgt', () => {
  const t = x.tenancy();
  x.sollstellung(t);
  assert.throws(() => settings.save(t.number, { ledger_from: '2024-12', version: 0 }, x.me), /nicht vor dem Vertragsbeginn/);
  assert.throws(() => settings.save(t.number, { ledger_from: '2025-03', opening_cents: 12000, version: 0 }, x.me), /Notiz/);
  settings.save(t.number, { ledger_from: '2025-03', opening_cents: 12000, opening_note: 'Rückstand laut alter Liste', version: 0 }, x.me);
  assert.deepEqual(months(x.state(t)), { '2025-03': 107000 });
  assert.equal(x.state(t).open[0].kind, 'opening');
  assert.throws(() => settings.save(t.number, { opening_cents: 0, version: 0 }, x.me), /version/);
  settings.save(t.number, { opening_cents: -3000, opening_note: 'Guthaben', version: 1 }, x.me);
  assert.deepEqual([x.state(t).balance, x.state(t).unapplied], [92000, 0]);
});

test('Vorschau der nächsten Monate rechnet nur', () => {
  const t = x.tenancy({ start: '2025-01-01', end: null });
  x.make('term', { agreement: t.number, kind: 'cold_rent', amount_cents: 80000, valid_from: '2100-01-01', reason: 'step' });
  const out = view.account(t.number);
  assert.equal(out.preview.length, 12);
  assert.equal(out.preview[0].total_cents, 95000);
  assert.equal(out.entries.length, 0);
});

test('Sammellauf mit dry_run ändert nichts und berichtet Soll, Ist, offen', async () => {
  const t = x.tenancy();
  x.pay(t, '2025-01-03', 95000);
  const before_ = x.db.one('SELECT (SELECT count(*) FROM ledger_item) AS i, (SELECT count(*) FROM ledger_payment) AS p');
  const dry = await run.run({ dry_run: true, agreement: t.number }, x.me);
  assert.deepEqual([dry.dry_run, dry.created, dry.imported >= 1, dry.due_total_cents, dry.paid_cents, dry.open_cents], [true, 9, true, 285000, 95000, 190000]);
  assert.deepEqual(x.db.one('SELECT (SELECT count(*) FROM ledger_item) AS i, (SELECT count(*) FROM ledger_payment) AS p'), before_);
  const real = await run.run({ agreement: t.number }, x.me);
  assert.equal(real.open_cents, 190000);
  assert.equal((await run.run({ agreement: t.number }, x.me)).created, 0);
});

test('Hinweise: dreimal dieselbe Abweichung, Rückstand, § 543, bis zum 10. nichts, Verjährung', async () => {
  const t = x.tenancy({ name: 'Paula Muster', start: '2025-01-01', end: null, cold: 100000, service: 0, heating: 0 });
  x.sollstellung(t, '2025-05-20');
  for (const day of ['2025-01-03', '2025-02-03', '2025-03-03']) x.pay(t, day, 98500, { counterparty: 'Paula Muster', from: x.iban(901) });
  x.db.run("INSERT INTO ledger_payer (agreement, iban, name, created_by, created_at) VALUES (?, ?, 'Paula Muster', 'erika@beispiel.de', '2025-01-01')", t.row().id, x.iban(901));
  await x.fetch();
  const codes = (now) => require('../lib/ledger-notices').noticesOf(t.row(), x.state(t, now), now);
  const early = codes('2025-04-12');
  assert.match(early.find((n) => n.code === 'same_deviation').text, /seit 01\.2025 15,00 € zu wenig/);
  assert.ok(early.some((n) => n.code === 'nothing_by_tenth'));
  const late = codes('2025-07-01').map((n) => n.code);
  assert.ok(late.includes('arrears') && late.includes('termination_level'), late.join());
  assert.ok(codes('2028-11-01').some((n) => n.code === 'limitation'));
});
