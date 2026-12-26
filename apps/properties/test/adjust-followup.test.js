'use strict';
/** Regressions of the second review: notice withdrawn or late, one letter at a time, stale PDF, validity of the shipment, advances. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { fx, me, db, setup, teardown, tenancy, setDay, statement } = require('./adjust-fixtures');
const store = require('../lib/adjust-store');
const progress = require('../lib/adjust-progress');
const answer = require('../lib/adjust-answer');
const sender = require('../lib/adjust-send');
const view = require('../lib/adjust-view');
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
const notice = (t, on, by, end) => db.run('UPDATE agreement SET terminated_on = ?, terminated_by = ?, end_on = ? WHERE id = ?', on, by, end, t.row().id);
const history = (number) => db.all("SELECT new_value FROM events WHERE object = 'rent_adjustment' AND record = ? AND field = 'term'", at(number).id).map((e) => e.new_value);
const works = { type: 'modernization', cost_cents: 1200000, justification: 'Fenster', announced_properly: true, announced_cents: 8000 };
async function received(t, ask) {
  const { number } = store.propose(t.number, ask, me);
  await release(number);
  progress.receipt(number, v(number), me);
  return number;
}

test('Kündigung berichtigt: der Lauf legt die zurückgenommene Position wieder an, mit Grund im Verlauf', async () => {
  for (const [ask, by, cents] of [[works, 'tenant', 78000], [{ type: 'comparable' }, 'landlord', 84000]]) {
    setDay();
    const t = tenancy();
    const number = await received(t, ask);
    if (ask.type === 'comparable') progress.consent(number, { ...v(number), outcome: 'full' }, me);
    notice(t, '2026-12-28', by, '2027-01-31');
    await tick(null);
    assert.equal(t.terms().length, 1, by);
    notice(t, null, null, null);
    await tick(null);
    assert.equal(t.terms().at(-1).amount_cents, cents, by);
    assert.ok(at(number).term_number);
    assert.match(history(number)[0], /zurückgenommen: .*Mietende/);
    assert.match(history(number)[1], /wieder angelegt .*berichtigt/);
  }
});

test('Kündigung vor Fristende, erst nach „Wirksam“ erfasst: Aktion für eine Person, keine Automatik', async () => {
  setDay();
  const t = tenancy();
  const number = await received(t, works);
  setDay('2027-03-05');
  await tick(null);
  assert.equal(at(number).status, 'effective');
  notice(t, '2027-02-26', 'tenant', '2027-04-30');
  await tick(null);
  assert.equal(at(number).status, 'effective');
  assert.equal(t.terms().length, 2);
  const action = due('2027-03-05').find((d) => d.key === `late:${number}`);
  assert.match(action.detail, /Kündigung vor Fristende: Sonderkündigung prüfen, Soll berichtigen/);
  assert.equal(view.list({ q: number }).items[0].hold, 'late');
  await answer.termination(number, { ...v(number), special: false }, me);
  assert.ok(!due('2027-03-05').some((d) => d.key === `late:${number}`));
  setDay();
});

test('ein Schreiben nach dem anderen: keine Freigabe, solange eines ohne Zugang unterwegs ist', async () => {
  setDay();
  const t = tenancy({ heating_arrangement: 'flat_rate' });
  statement(t, '2025-01-01', '2025-12-31', [['cost', 240000]]);
  const first = store.propose(t.number, { type: 'comparable' }, me).number;
  const second = store.propose(t.number, { type: 'advance' }, me).number;
  const early = await sender.preview(second, me);
  await release(first);
  const waits = new RegExp(`${first} freigegeben, aber noch nicht zugegangen`);
  assert.match((await sender.preview(second, me)).problems.join(' '), waits);
  await assert.rejects(sender.send(second, { ...v(second), fingerprint: early.fingerprint }, me), waits);
  progress.sent(first, v(first), me);
  assert.match((await sender.preview(second, me)).problems.join(' '), /verschickt, aber noch nicht zugegangen/);
  progress.receipt(first, v(first), me);
  await release(second);
});

test('das PDF einer Freigabe aus früherem Monat wird nicht wiederverwendet; die Sendung trägt „gültig bis“', async () => {
  setDay();
  const t = tenancy();
  const { number } = store.propose(t.number, { type: 'comparable' }, me);
  await release(number);
  assert.equal(fx.shipments.at(-1).valid_until, '2026-12-31');
  const released = await sender.pdf(number, me);
  assert.ok(released.equals(await sender.pdf(number, me)));
  setDay('2027-01-04');
  assert.ok(!released.equals(await sender.pdf(number, me)));
  setDay();
});

test('§ 560 Abs. 4: die neue Vorauszahlung gilt mit Beginn des übernächsten Monats nach Zugang', async () => {
  setDay();
  const t = tenancy({ table: 0, heating_arrangement: 'flat_rate' });
  statement(t, '2025-01-01', '2025-12-31', [['cost', 240000]]);
  const { number } = store.propose(t.number, { type: 'advance' }, me);
  assert.match((await release(number)).body, /mit Beginn des übernächsten Monats nach Zugang/);
  progress.receipt(number, v(number), me);
  assert.equal(at(number).effective_on, '2027-02-01');
});
