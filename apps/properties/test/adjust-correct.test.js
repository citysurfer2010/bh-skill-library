'use strict';
/** The way back and the findings of the review: corrections of dispatch and receipt, the waiver, sums, blocked reasons, a stuck shipment. */
const x = require('./adjust-fixtures');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/adjust-store');
const progress = require('../lib/adjust-progress');
const correct = require('../lib/adjust-correct');
const answer = require('../lib/adjust-answer');
const sender = require('../lib/adjust-send');
const view = require('../lib/adjust-view');
const { post } = require('../lib/ledger-post');

const { me, db, setDay, tenancy } = x;
const v = (n) => ({ version: store.rowOf(n).version });
const release = async (n) => {
  const p = await sender.preview(n, me);
  assert.deepEqual(p.problems, []);
  await sender.send(n, { ...v(n), fingerprint: p.fingerprint }, me);
  return p.content.body;
};
const made = async (t, input = { type: 'comparable' }) => { const r = store.propose(t.number, input, me); await release(r.number); return r.number; };
const modern = { type: 'modernization', cost_cents: 1200000, justification: 'Fenster', announced_properly: true, announced_cents: 8000 };
const history = (n) => view.detail(n).events.map((e) => String(e.new_value)).join(' | ');

before(() => x.setup());
after(() => x.teardown());

test('Versandtag berichtigen und zurücknehmen; beides steht im Verlauf', async () => {
  setDay();
  const n = await made(tenancy());
  progress.sent(n, { ...v(n), sent_on: '2026-12-26' }, me);
  setDay('2027-01-05');
  assert.equal((await correct.sent(n, { ...v(n), sent_on: '2027-01-04' }, me)).sent_on, '2027-01-04');
  await assert.rejects(correct.sent(n, { ...v(n), sent_on: '2026-12-01' }, me), /nicht vor der Freigabe/);
  const back = await correct.sent(n, { ...v(n), sent_on: null }, me);
  assert.deepEqual([back.status, back.sent_on], ['checked', null]);
  assert.match(history(n), /checked: Versand am 04\.01\.2027 zurückgenommen.*2027-01-04/);
  await assert.rejects(correct.sent(n, { ...v(n), sent_on: null }, me), /nicht berichtigen/);
});

test('Was BH Versand gesendet hat oder gerade sendet, wird nicht zurückgenommen; ohne Antwort von dort auch nicht', async () => {
  setDay();
  const n = await made(tenancy());
  progress.sent(n, { ...v(n), sent_on: '2026-12-26' }, me);
  const refused = async (deliveries, message) => {
    x.fx.deliveries = deliveries;
    try {
      assert.match((await correct.takeBackSent(n, me)).refusal, message);
      await assert.rejects(correct.sent(n, { ...v(n), sent_on: null }, me), message);
      assert.equal(store.rowOf(n).status, 'sent');
    } finally { x.fx.deliveries = null; }
  };
  await refused([{ channel: 'email', state: 'gesendet', sent_at: '2026-12-26T10:00:00Z' }], /Sendung VS-\d+ ist am 26\.12\.2026 rausgegangen und lässt sich nicht zurücknehmen/);
  for (const state of ['läuft', 'unklar', 'angehalten']) await refused([{ channel: 'email', state }], /lässt sich nicht zurücknehmen/);
  await refused('kaputt', /nicht erreichbar/);
  x.fx.deliveries = [{ channel: 'email', state: 'fehlgeschlagen' }];
  try { assert.equal((await correct.sent(n, { ...v(n), sent_on: null }, me)).status, 'checked'); } finally { x.fx.deliveries = null; }
});

test('Zugang berichtigen: Fristen neu, nach der Antwort nicht mehr', async () => {
  setDay();
  const n = await made(tenancy());
  progress.receipt(n, { ...v(n), received_on: '2026-12-26' }, me);
  setDay('2027-01-20');
  const moved = await correct.receipt(n, { ...v(n), received_on: '2027-01-11' }, me);
  assert.deepEqual([moved.status, moved.received_on, moved.consent_until, moved.effective_on], ['delivered', '2027-01-11', '2027-03-31', '2027-04-01']);
  // a failing day changes nothing
  await assert.rejects(correct.receipt(n, { ...v(n), received_on: '2026-12-01' }, me), /nicht vor der Freigabe/);
  assert.equal(store.rowOf(n).received_on, '2027-01-11');
  const gone = await correct.receipt(n, { ...v(n), received_on: null }, me);
  assert.deepEqual([gone.status, gone.received_on, gone.consent_until, gone.sue_until, gone.effective_on], ['sent', null, null, null, '2027-03-01']);
  assert.match(history(n), /sent: Zugang am 11\.01\.2027 zurückgenommen/);
  progress.receipt(n, { ...v(n), received_on: '2027-01-11' }, me);
  progress.consent(n, { ...v(n), outcome: 'full', consent_on: '2027-01-15' }, me);
  await assert.rejects(correct.receipt(n, { ...v(n), received_on: '2027-01-12' }, me), /Antwort des Mieters ist schon eingetragen/);
});

test('Zugang berichtigen nimmt die angelegte Position zurück; bei gebuchtem Soll wird abgelehnt', async () => {
  setDay();
  const t = tenancy();
  const n = await made(t, modern);
  progress.receipt(n, v(n), me);
  const first = store.rowOf(n).effective_on;
  assert.deepEqual(t.terms().map((r) => r.valid_from), ['2020-01-01', first]);
  setDay('2027-01-20');
  const moved = await correct.receipt(n, { ...v(n), received_on: '2027-01-11' }, me);
  assert.notEqual(moved.effective_on, first);
  assert.deepEqual(t.terms().map((r) => r.valid_from), ['2020-01-01', moved.effective_on]);
  await correct.receipt(n, { ...v(n), received_on: null }, me);
  assert.deepEqual(t.terms().map((r) => [r.valid_from, r.valid_to]), [['2020-01-01', null]]);
  progress.receipt(n, { ...v(n), received_on: '2027-01-11' }, me);
  setDay(moved.effective_on);
  db.tx(() => post(t.row(), me));
  const kept = store.rowOf(n);
  for (const day of [null, '2027-01-12']) await assert.rejects(correct.receipt(n, { ...v(n), received_on: day }, me), /Soll gebucht/);
  assert.deepEqual(store.rowOf(n), kept);
});

test('Summe je Ansicht; „Wartet“ nur Verschickt und Zugegangen; Verzicht zurücknehmen', async () => {
  setDay();
  const t = tenancy();
  const n = await made(t);
  const sum = (name) => view.list({ view: name, q: t.number }).potential_year_cents;
  const has = (name) => view.list({ view: name, q: t.number }).items.some((r) => r.number === n);
  assert.deepEqual([has('waiting'), has('todo')], [false, true]);
  progress.receipt(n, v(n), me);
  assert.deepEqual([has('waiting'), sum('waiting')], [true, 168000]);
  progress.consent(n, { ...v(n), outcome: 'partial', consented_cents: 75000 }, me);
  assert.equal(sum('all'), 60000);
  progress.restSettled(n, v(n), me);
  assert.equal(correct.restReopen(n, v(n), me).rest_closed_at, null);
  assert.match(history(n), /erledigt \| .*wieder offen|wieder offen/);
  assert.throws(() => correct.restReopen(n, v(n), me), /kein Verzicht/);
  const other = tenancy();
  const o = await made(other);
  progress.receipt(o, v(o), me);
  progress.consent(o, { ...v(o), outcome: 'rejected' }, me);
  assert.equal(view.list({ view: 'todo', q: other.number }).potential_year_cents, 0);
});

test('Gesperrtes nennt einen festen Code je Grund', () => {
  setDay();
  const t = tenancy({ table: 0 });
  const codes = (type) => view.development(t.number).next.find((r) => r.type === type).codes;
  assert.deepEqual(codes('comparable'), ['rent_table_missing']);
  const index = tenancy({ rent_adjustment: 'index', table: 0 });
  assert.deepEqual(view.development(index.number).next.find((r) => r.type === 'index').codes, ['base_month_missing']);
  const fixed = tenancy({ end_on: '2030-12-31' });
  assert.ok(view.development(fixed.number).next.find((r) => r.type === 'comparable').codes.includes('agreement_needed'));
});

test('Zugang: Vorschau wie der Eintrag nicht vor der Freigabe; keine Warnung ohne berechnetes Datum', async () => {
  setDay();
  const t = tenancy();
  const n = await made(t, { type: 'agreement', new_cents: 75000, effective_on: '2027-03-01', justification: 'Küche' });
  assert.throws(() => progress.outlook(n, '2026-12-01'), /nicht vor der Freigabe/);
  assert.deepEqual(progress.receipt(n, v(n), me).warnings, []);
});

test('Brief nennt den Betrag einer schon zugegangenen späteren Position', async () => {
  setDay('2027-01-05');
  const t = tenancy();
  const first = await made(t, modern);
  progress.receipt(first, v(first), me);
  const from = store.rowOf(first).effective_on.split('-').reverse().join('\\.');
  const second = store.propose(t.number, { type: 'agreement', term_kind: 'service_advance', new_cents: 17000, effective_on: '2027-02-01', justification: 'Vorauszahlung' }, me);
  const body = await release(second.number);
  assert.match(body, new RegExp(`beträgt dann 920,00\\s€ statt bisher 900,00\\s€\\. Ab ${from} beträgt sie 1\\.000,00\\s€\\.`));
});

test('Teil der Sendung raus, neuer Monat: keine neue Freigabe, Verwerfen in einem Schritt', async () => {
  setDay();
  const n = await made(tenancy());
  setDay('2027-01-04');
  x.fx.refuse = true;
  x.fx.deliveries = [{ channel: 'email', state: 'gesendet', sent_at: '2026-12-26T10:00:00Z' }, { channel: 'post', state: 'geplant' }];
  try {
    const p = await sender.preview(n, me);
    assert.deepEqual([p.stuck, p.released], [true, true]);
    await assert.rejects(sender.send(n, v(n), me), /schon raus/);
    const out = await answer.discard(n, { ...v(n), reason: 'neu beginnen' }, me);
    assert.equal(out.status, 'discarded');
    assert.match(out.warnings.join(' '), /schon raus/);
  } finally { x.fx.refuse = false; x.fx.deliveries = null; }
});

const { tick, due } = require('../lib/adjust-run');
const records = x.records;
/** A modernisation that has arrived, with its new position. */
const arrived = async () => {
  setDay();
  const t = tenancy();
  const n = await made(t, modern);
  progress.receipt(n, v(n), me);
  return { t, n, term: () => db.one('SELECT * FROM term WHERE number = ?', store.rowOf(n).term_number) };
};

test('Ganz raus ist auch im neuen Monat kein Hängefall; Verwerfen erst nach „Verschickt“', async () => {
  setDay();
  const n = await made(tenancy());
  setDay('2027-01-04');
  Object.assign(x.fx, { refuse: true, status: 'Versendet', deliveries: [{ channel: 'email', state: 'gesendet', sent_at: '2026-12-26T10:00:00Z' }] });
  try {
    const p = await sender.preview(n, me);
    assert.deepEqual([p.released, !!p.stuck], [true, false]);
    await assert.rejects(sender.send(n, v(n), me), /ganz raus/);
    await assert.rejects(answer.discard(n, { ...v(n), reason: 'x' }, me), /erst im Versandfenster „Verschickt“ eintragen/);
    assert.equal(progress.sent(n, { ...v(n), sent_on: '2026-12-26' }, me).status, 'sent');
  } finally { Object.assign(x.fx, { refuse: false, status: 'Entwurf', deliveries: null }); }
});

test('Von Hand geänderte oder überholte Position wird nicht zurückgenommen, auch nicht vom täglichen Lauf', async () => {
  for (const change of [{ amount_cents: 76000 }, { valid_to: '2028-12-31' }]) {
    const { n, term } = await arrived();
    records.update('term', term().number, { version: term().version, ...change }, me);
    await assert.rejects(correct.receipt(n, { ...v(n), received_on: null }, me), /Bitte zuerst die Vertragspositionen prüfen/);
    assert.equal(store.rowOf(n).status, 'delivered');
  }
  const later = await arrived();
  records.create('term', { agreement: later.t.number, kind: 'cold_rent', amount_cents: 99000, valid_from: '2028-01-01', reason: 'agreement' }, me);
  await assert.rejects(correct.receipt(later.n, { ...v(later.n), received_on: null }, me), /Vertragspositionen prüfen/);

  const { t, n, term } = await arrived();
  records.update('term', term().number, { version: term().version, amount_cents: 76000 }, me);
  const agreement = (values) => records.update('agreement', t.number, { version: t.row().version, ...values }, me);
  const kept = term();
  agreement({ terminated_on: '2026-12-26', terminated_by: 'tenant', end_on: '2027-02-28' });
  assert.deepEqual((await tick(null)).failed, []);
  assert.deepEqual(term(), kept);
  assert.ok(due('2026-12-26').some((a) => a.url.endsWith(n) && /Vertragspositionen prüfen/.test(a.detail)));
  agreement({ terminated_on: null, terminated_by: null, end_on: null });
  await tick(null);
  assert.deepEqual(term(), kept);
});

test('Zugang bleibt, solange ein weiteres Schreiben zum Vertrag darauf aufbaut oder eine Anpassung offen ist', async () => {
  const { t, n } = await arrived();
  const second = await made(t, { type: 'agreement', term_kind: 'service_advance', new_cents: 17000, effective_on: '2027-06-01', justification: 'Vorauszahlung' });
  for (const day of [null, '2026-12-26']) await assert.rejects(correct.receipt(n, { ...v(n), received_on: day }, me), new RegExp(`${second} zum selben Vertrag ist freigegeben`));
  const done = await arrived();
  setDay(store.rowOf(done.n).effective_on);
  await tick(null);
  const open = store.propose(done.t.number, { type: 'agreement', term_kind: 'cold_rent', new_cents: 90000, effective_on: '2027-09-01', justification: 'Küche' }, me).number;
  await assert.rejects(correct.receipt(done.n, { ...v(done.n), received_on: null }, me), new RegExp(`${open} ist zu dieser Position offen`));
  assert.equal(store.rowOf(done.n).status, 'effective');
});

test('Rückgängig nimmt auch den Verzicht zurück; bei „Abgelehnt“ kein Verweis auf „Rückgängig“', async () => {
  setDay();
  const n = await made(tenancy());
  progress.receipt(n, v(n), me);
  progress.consent(n, { ...v(n), outcome: 'partial', consented_cents: 75000 }, me);
  progress.restSettled(n, v(n), me);
  assert.equal(progress.undo(n, v(n), me).rest_closed_at, null);
  progress.consent(n, { ...v(n), outcome: 'rejected' }, me);
  await assert.rejects(correct.receipt(n, { ...v(n), received_on: null }, me), (e) => /schon eingetragen, der Zugang bleibt so/.test(e.message) && !/Rückgängig/.test(e.message));
});

test('Versandtag aus BH Versand bleibt; der Zugang geht nicht davor. Selbst übergeben zieht er mit', async () => {
  setDay();
  const n = await made(tenancy());
  setDay('2026-12-30');
  progress.sent(n, { ...v(n), sent_on: '2026-12-30' }, me);
  progress.receipt(n, { ...v(n), received_on: '2026-12-30' }, me);
  x.fx.deliveries = [{ channel: 'email', state: 'gesendet', sent_at: '2026-12-30T10:00:00Z' }];
  try {
    await assert.rejects(correct.receipt(n, { ...v(n), received_on: '2026-12-28' }, me), /nicht vor dem Versand/);
    assert.deepEqual([store.rowOf(n).received_on, store.rowOf(n).sent_on], ['2026-12-30', '2026-12-30']);
  } finally { x.fx.deliveries = null; }
  const moved = await correct.receipt(n, { ...v(n), received_on: '2026-12-28' }, me);
  assert.deepEqual([moved.received_on, moved.sent_on], ['2026-12-28', '2026-12-28']);
});
