'use strict';
/** Regressions of the independent review, points 1 to 6: letter dates, advances, notice after sending, order of the days. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { fx, me, db, setup, teardown, tenancy, setDay, statement } = require('./adjust-fixtures');
const store = require('../lib/adjust-store');
const progress = require('../lib/adjust-progress');
const answer = require('../lib/adjust-answer');
const sender = require('../lib/adjust-send');
const { tick } = require('../lib/adjust-run');
const { due } = require('../lib/adjust-due');

before(setup);
after(async () => { setDay(); await teardown(); });

const at = (number) => store.rowOf(number);
const v = (number) => ({ version: at(number).version });
async function release(number) {
  const seen = await sender.preview(number, me);
  assert.deepEqual(seen.problems, []);
  await sender.send(number, { ...v(number), fingerprint: seen.fingerprint }, me);
  return seen.content;
}
const advances = (t) => store.propose(t.number, { type: 'advance' }, me);
const terminate = (t, on, end, by = 'tenant') => db.run('UPDATE agreement SET terminated_on = ?, terminated_by = ?, end_on = ? WHERE id = ?', on, by, end, t.row().id);
const modernise = (t) => store.propose(t.number, { type: 'modernization', cost_cents: 1200000, justification: 'Fenster', announced_properly: true, announced_cents: 8000 }, me);

test('P1: gesetzliche Formel zuerst, Datum nur bei Zugang im Monat; Freigabe aus früherem Monat wird neu freigegeben', async () => {
  setDay('2026-12-30');
  const t = tenancy();
  const { number } = store.propose(t.number, { type: 'comparable' }, me);
  const first = await release(number);
  assert.match(first.body, /bis zum Ablauf des zweiten Kalendermonats nach Zugang dieses Schreibens, bei Zugang noch im Dezember 2026 also bis zum/);
  assert.match(first.body, /verschieben sich die genannten Daten/);
  const old = at(number).shipment;
  setDay('2027-02-10');
  const again = await sender.preview(number, me);
  assert.equal(again.released, false);
  assert.match(again.content.body, /noch im Februar 2027 also ab dem 01\.05\.2027/);
  await sender.send(number, { ...v(number), fingerprint: again.fingerprint }, me);
  assert.equal(fx.discarded.at(-1), old);
  assert.equal(fx.shipments.at(-1).external_key, `properties:${number}:2`);
  assert.equal(at(number).status, 'checked');
  setDay();
});

test('P1: beim Zugang wird gewarnt, wenn die Daten im Brief nicht mehr passen', async () => {
  setDay('2026-12-30');
  const t = tenancy();
  const { number } = store.propose(t.number, { type: 'comparable' }, me);
  await release(number);
  setDay('2027-02-10');
  const out = progress.receipt(number, { ...v(number), received_on: '2027-02-10' }, me);
  assert.match(out.warnings.join(' '), /01\.03\.2027.*01\.05\.2027/);
  assert.equal(out.effective_on, '2027-05-01');
  setDay();
});

test('P2: die Abrechnung des Folgejahres passt die Vorauszahlung wieder an', () => {
  const term = (kind, amount_cents, reason = 'initial', valid_from = '2020-01-01', valid_to) => ({ kind, amount_cents, valid_from, reason, ...(valid_to ? { valid_to } : {}) });
  const t = tenancy({ table: 0, heating_arrangement: 'flat_rate', terms: [term('cold_rent', 70000), term('service_advance', 15000, 'initial', '2020-01-01', '2025-12-31'), term('service_advance', 15000, 'after_statement', '2026-01-01')] });
  setDay('2027-03-01');
  statement(t, '2026-01-01', '2026-12-31', [['cost', 240000]]);
  statement(t, '2025-01-01', '2025-12-31', [['cost', 200000]]);
  assert.equal(store.calculation(t.number, { type: 'advance' }).calc.new_cents, 20000);
  setDay();
});

test('P3: beide Vorauszahlungen in einem Vorgang und einem Schreiben mit dem richtigen Gesamtbetrag', async () => {
  const t = tenancy({ table: 0 });
  statement(t, '2025-01-01', '2025-12-31', [['cost', 240000], ['heating', 120000]]);
  await tick(null);
  const rows = db.all('SELECT * FROM adjust WHERE agreement = ?', t.row().id);
  assert.equal(rows.length, 1);
  const { number } = rows[0];
  const letter = await release(number);
  assert.match(letter.body, /beträgt dann 1\.000,00 €/);
  assert.match(letter.body, /Dauerauftrag[^\n]*1\.000,00 €/);
  assert.match(letter.body, /Heizkosten-Vorauszahlung beträgt derzeit 50,00 €\. Sie beträgt künftig 100,00 €/);
  progress.receipt(number, v(number), me);
  const added = () => db.all("SELECT kind, amount_cents FROM term WHERE agreement = ? AND reason = 'after_statement' AND archived_at IS NULL ORDER BY kind", t.row().id).map((x) => `${x.kind}:${x.amount_cents}`);
  assert.deepEqual(added(), ['heating_advance:10000', 'service_advance:20000']);
  progress.undo(number, v(number), me);
  assert.deepEqual(added(), []);
});

test('P4: Heizkosten unter zwölf Monaten geben keinen Betrag, Betriebskosten einen Hinweis', () => {
  const t = tenancy({ table: 0, start: '2025-12-01' });
  statement(t, '2025-01-01', '2025-12-31', [['cost', 365000], ['heating', 30000]], { heating_method: 'days' });
  const { calc } = store.calculation(t.number, { type: 'advance' });
  assert.deepEqual(calc.positions.map((p) => p.term_kind), ['service_advance']);
  assert.match(calc.notes.join(' '), /nur 1 Monate abgerechnet/);
  assert.match(calc.notes.join(' '), /Heizkosten[^.]*nur 1 Monate.*kein Betrag/);
});

test('P5: nach Kündigung durch den Mieter hält die App an und fragt', async () => {
  const t = tenancy({ table: 0 });
  const { number } = modernise(t);
  await release(number);
  progress.receipt(number, v(number), me);
  terminate(t, '2027-01-10', '2027-04-30');
  setDay('2027-03-02');
  await tick(null);
  assert.equal(at(number).status, 'delivered');
  assert.equal(t.terms().length, 1, 'die neue Position ist zurückgenommen');
  assert.ok(due('2027-03-02').some((d) => d.key === `hold:${number}:termination`));
  const out = await answer.termination(number, { ...v(number), special: false }, me);
  assert.equal(out.status, 'effective');
  assert.equal(t.terms().at(-1).amount_cents, 78000);
  setDay();
  const c = tenancy();
  const other = store.propose(c.number, { type: 'comparable' }, me);
  await release(other.number);
  progress.receipt(other.number, v(other.number), me);
  terminate(c, '2026-12-26', '2027-06-30');
  assert.throws(() => progress.consent(other.number, { ...v(other.number), outcome: 'full' }, me), /Sonderkündigung/);
  const gone = await answer.termination(other.number, { ...v(other.number), special: true }, me);
  assert.equal(gone.status, 'discarded');
  assert.equal(c.terms().length, 1);
});

test('P5: eine Wirkung nach dem Mietende ist gesperrt', async () => {
  const fixed = tenancy({ end_on: '2027-01-31', rent_adjustment: 'index', table: 0 });
  assert.match(store.calculation(fixed.number, { type: 'modernization', cost_cents: 1200000, announced_properly: true, announced_cents: 8000, index_exception: 'Gesetz' }).calc.blockers.join(' '), /nach dem Mietende/);
  const t = tenancy();
  const { number } = store.propose(t.number, { type: 'comparable' }, me);
  await release(number);
  terminate(t, '2026-12-26', '2027-01-31', 'landlord');
  assert.throws(() => progress.receipt(number, v(number), me), /nach dem Mietende/);
});

test('P6: Versand nicht vor der Freigabe, Antwort nicht vor dem Zugang', async () => {
  const t = tenancy();
  const { number } = store.propose(t.number, { type: 'comparable' }, me);
  await release(number);
  assert.throws(() => progress.sent(number, { ...v(number), sent_on: '2025-12-28' }, me), /nicht vor der Freigabe/);
  assert.throws(() => progress.receipt(number, { ...v(number), received_on: '2025-12-28' }, me), /nicht vor der Freigabe/);
  progress.receipt(number, v(number), me);
  assert.throws(() => progress.consent(number, { ...v(number), outcome: 'full', consent_on: '2024-01-01' }, me), /nicht vor dem Zugang/);
  assert.equal(t.terms().length, 1);
});
