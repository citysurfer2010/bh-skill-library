'use strict';
/** The rent adjustment from proposal to the new position: statuses, confirmation by a person, deadlines, the daily run, rights. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { fx, me, db, setup, teardown, tenancy, setDay } = require('./adjust-fixtures');
const answer = require('../lib/adjust-answer');
const store = require('../lib/adjust-store');
const progress = require('../lib/adjust-progress');
const sender = require('../lib/adjust-send');
const values = require('../lib/adjust-values');
const { tick } = require('../lib/adjust-run');
const { post } = require('../lib/ledger-post');
const { today } = require('../lib/dates');

before(setup);
after(teardown);

const propose = (t, more = {}) => store.propose(t.number, { type: 'comparable', ...more }, me);
const at = (number) => store.rowOf(number);
const v = (number) => ({ version: at(number).version });
async function release(number) {
  const seen = await sender.preview(number, me);
  assert.deepEqual(seen.problems, []);
  return sender.send(number, { ...v(number), fingerprint: seen.fingerprint }, me);
}

test('Vorschlag: Höchstbetrag, nur eine offene Anpassung je Position, weniger ja, mehr nein', () => {
  const t = tenancy();
  assert.throws(() => propose(t, { new_cents: 90000 }), /zwischen/);
  const row = propose(t, { new_cents: 80000 });
  assert.match(row.number, /^MA-\d{4}$/);
  assert.equal(row.new_cents, 80000);
  assert.throws(() => propose(t), /schon eine Anpassung offen/);
  assert.throws(() => store.move(at(row.number), 'effective', me), /geht es nicht/);
  assert.throws(() => progress.consent(row.number, { ...v(row.number), outcome: 'full' }, me), /keine Zustimmung/);
  assert.throws(() => progress.discard(row.number, v(row.number), me), /Grund fehlt/);
});

test('Ausschlüsse: Entwurf, Kündigung, Staffel, befristet ohne Vereinbarung, Regel fehlt', () => {
  const reason = (more) => { const t = tenancy(more); return store.calculation(t.number, { type: 'comparable' }).calc.blockers.join(' '); };
  assert.match(reason({ draft: true }), /Entwurf/);
  assert.match(reason({ terminated_on: '2026-06-01', terminated_by: 'tenant' }), /Gekündigt/);
  assert.match(reason({ rent_adjustment: 'stepped' }), /Staffelmiete/);
  assert.match(reason({ rent_adjustment: 'index' }), /Indexmiete/);
  assert.match(reason({ city: 'Nirgendwo' }), /Regeln für Nirgendwo fehlen/);
  const fixed = tenancy({ end_on: '2029-12-31' });
  assert.match(store.calculation(fixed.number, { type: 'comparable' }).calc.blockers.join(' '), /befristet bis 31\.12\.2029/);
  values.saveSetting(fixed.number, { increase_agreed: 'Nachtrag zum Vertrag' }, me);
  assert.deepEqual(store.calculation(fixed.number, { type: 'comparable' }).calc.blockers, []);
});

test('Schreiben: Pflichtangaben, Fingerabdruck, gleichzeitige Freigabe geht genau einmal', async () => {
  const t = tenancy();
  const { number } = propose(t);
  const seen = await sender.preview(number, me);
  for (const part of [/Zustimmung/, /qualifizierter Mietspiegel/, /Fundstelle: Mietspiegel, Seite 3/, /Kappungsgrenze von 20 %/, /zweiten Kalendermonats/, /840,00 €/]) assert.match(seen.content.body, part);
  assert.ok((await sender.pdf(number, me)).subarray(0, 4).equals(Buffer.from('%PDF')));
  await assert.rejects(sender.send(number, { ...v(number), fingerprint: 'alt' }, me), /geändert/);
  const before_ = fx.shipments.length;
  const input = { ...v(number), fingerprint: seen.fingerprint };
  const both = await Promise.allSettled([sender.send(number, input, me), sender.send(number, input, me)]);
  assert.equal(both.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(fx.shipments.length, before_ + 1);
  assert.equal(at(number).status, 'checked');
  assert.equal(fx.shipments.at(-1).external_key, `properties:${number}`);
  await sender.send(number, v(number), me);
  assert.throws(() => db.run('DELETE FROM adjust_letter'), /IMMUTABLE/);
});

test('Zugang setzt die Fristen; Teilzustimmung legt genau eine Position an; zurück nur ohne Soll', async () => {
  const t = tenancy();
  const { number } = propose(t);
  await release(number);
  progress.receipt(number, { ...v(number), received_on: today() }, me);
  let row = at(number);
  assert.equal(row.status, 'delivered');
  assert.ok(row.consent_until < row.sue_until && row.sue_until < '9999');
  assert.equal(t.terms().length, 1, 'ohne Zustimmung keine neue Position');
  assert.throws(() => progress.consent(number, { ...v(number), outcome: 'partial', consented_cents: 90000 }, me), /zwischen/);
  progress.consent(number, { ...v(number), outcome: 'partial', consented_cents: 75000 }, me);
  row = at(number);
  assert.equal(row.status, 'partly_consented');
  const [old, next] = t.terms();
  assert.equal(next.amount_cents, 75000);
  assert.equal(next.valid_from, row.effective_on);
  assert.ok(old.valid_to < next.valid_from);
  assert.throws(() => progress.consent(number, { ...v(number), outcome: 'full' }, me), /keine Zustimmung/);
  await tick(null, row.effective_on);
  await tick(null, row.effective_on);
  assert.equal(at(number).status, 'effective');
  assert.equal(t.terms().length, 2);
  progress.undo(number, v(number), me);
  assert.equal(at(number).status, 'delivered');
  assert.equal(t.terms().length, 1);
  assert.equal(t.terms()[0].valid_to, null);
});

test('rückwirkend wirksam: die Sollstellung nimmt die neue Miete, danach nicht mehr rückgängig', async () => {
  setDay('2026-01-05');
  const t = tenancy({ start: '2025-01-01', city: 'Beispielort Süd' });
  const { number } = propose(t);
  await release(number);
  setDay('2026-02-05');
  progress.receipt(number, { ...v(number), received_on: '2026-01-10' }, me);
  assert.equal(at(number).effective_on, '2026-04-01');
  assert.equal(at(number).consent_until, '2026-03-31');
  assert.equal(at(number).sue_until, '2026-06-30');
  progress.consent(number, { ...v(number), outcome: 'full', consent_on: '2026-02-01' }, me);
  assert.equal(at(number).status, 'consented');
  setDay('2026-04-10');
  await tick(null);
  assert.equal(at(number).status, 'effective');
  db.tx(() => post(t.row(), me));
  const april = db.one("SELECT sum(amount_cents) AS s FROM ledger_item WHERE agreement = ? AND month = '2026-04' AND kind = 'cold_rent'", t.row().id);
  assert.equal(april.s, at(number).new_cents);
  assert.throws(() => progress.undo(number, v(number), me), /Soll gebucht/);
  setDay();
});

test('Frist abgelaufen und Aktionen zu Fristen, je einmal; Versandstand aus BH Versand', async () => {
  setDay('2026-01-05');
  const t = tenancy({ city: 'Beispielort Süd' });
  const { number } = propose(t);
  await release(number);
  setDay('2026-01-12');
  fx.status = 'Versendet';
  await tick(me, '2026-01-01');
  assert.equal(at(number).status, 'sent');
  fx.status = 'Entwurf';
  progress.receipt(number, { ...v(number), received_on: '2026-01-10' }, me);
  fx.cases = [];
  await tick(me, '2026-03-20');
  await tick(me, '2026-03-20');
  assert.equal(fx.cases.filter((c) => c.external_key.includes(`consent:${number}`)).length, 1);
  await tick(me, '2026-06-10');
  assert.equal(at(number).status, 'expired');
  await tick(me, '2026-06-10');
  assert.ok(fx.cases.some((c) => c.external_key.includes(`sue:${number}`)));
  setDay();
});

test('Index: Basismonat nach der Anpassung ist der neue Monat; Indexwerte nur mit Quelle', async () => {
  const t = tenancy({ rent_adjustment: 'index', table: 0 });
  const value = (month, value_milli) => values.save({ kind: 'vpi', month, value_milli, base_year: 2020, source: 'Destatis', as_of: today() }, me);
  assert.throws(() => values.save({ kind: 'vpi', month: '2025-01', value_milli: 100000, base_year: 2020, source: '', as_of: today() }, me), /Quelle/);
  value('2023-01', 100000); value('2025-01', 110000);
  values.saveSetting(t.number, { index_base_month: '2023-01' }, me);
  const row = store.propose(t.number, { type: 'index' }, me);
  assert.equal(row.new_cents, 77000);
  await release(row.number);
  assert.match(fx.shipments.at(-1).body, /110,0 Punkte/);
  progress.receipt(row.number, { ...v(row.number), received_on: today() }, me);
  assert.equal(t.terms().at(-1).reason, 'index');
  assert.match(store.calculation(t.number, { type: 'index' }).calc.blockers.join(' '), /schon eine neue Position/);
  const facts = require('../lib/adjust-facts');
  // years later the rent stands on the month of the last adjustment, not on the one of the contract
  assert.match(facts.calculate(facts.factsOf(t.row(), '2029-01-01'), 'index').blockers.join(' '), /Kein neuerer VPI-Wert/);
});

test('Vereinbarung und Modernisierung brauchen Begründung; Verwerfen', async () => {
  const t = tenancy();
  const day = `${Number(today().slice(0, 4)) + 1}-07-01`;
  const ask = { type: 'agreement', new_cents: 72000, effective_on: day };
  assert.throws(() => store.propose(t.number, ask, me), /Begründung/);
  const row = store.propose(t.number, { ...ask, justification: 'Neue Einbauküche' }, me);
  await release(row.number);
  const out = await answer.discard(row.number, { ...v(row.number), reason: 'doch nicht' }, me);
  assert.equal(out.status, 'discarded');
  assert.equal(fx.discarded.at(-1), out.shipment);
  const mod = store.propose(t.number, { type: 'modernization', cost_cents: 1200000, justification: 'Fenster', announced_properly: true, announced_cents: 8000 }, me);
  await release(mod.number);
  progress.sent(mod.number, v(mod.number), me);
  progress.receipt(mod.number, v(mod.number), me);
  assert.equal(t.terms().at(-1).amount_cents, 78000);
});
