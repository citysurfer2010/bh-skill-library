'use strict';
/**
 * Every kind in every status: the dialog of the adjustment offers a way on (final statuses apart), and the server takes every
 * button that changes something. Also the end of the tenancy before the effect, and an agreement waiting for its consent.
 */
const x = require('./adjust-fixtures');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const store = require('../lib/adjust-store');
const view = require('../lib/adjust-view');
const sender = require('../lib/adjust-send');
const progress = require('../lib/adjust-progress');
const values = require('../lib/adjust-values');
const { me, fx } = x;

before(async () => {
  await x.setup();
  values.save({ kind: 'vpi', month: '2023-12', value_milli: 117400, base_year: 2020, source: 'Destatis 61111-0002', as_of: '2026-12-01' }, me);
  values.save({ kind: 'vpi', month: '2026-11', value_milli: 122300, base_year: 2020, source: 'Destatis 61111-0002', as_of: '2026-12-01' }, me);
});
after(x.teardown);

/** The buttons of the page, from the files the browser runs. */
const page = { window: {}, PropUI: { euro: (c) => `${c} ct`, date: (d) => d || '', today: () => new Date().toISOString().slice(0, 10) } };
page.window = page;
vm.createContext(page);
for (const f of ['prop-adjust-api.js', 'prop-adjust-case.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'components', f), 'utf8'), page);
const buttons = (d) => [...page.PropAdjustCase.actions(d)].filter(Boolean).map((a) => a[0]);

const KINDS = {
  comparable: () => [x.tenancy(), { type: 'comparable' }],
  agreement: () => [x.tenancy(), { type: 'agreement', term_kind: 'cold_rent', new_cents: 75000, effective_on: '2027-03-01', justification: 'Abgesprochen' }],
  modernization: () => [x.tenancy(), { type: 'modernization', cost_cents: 1200000, justification: 'Fenster', announced_properly: true, announced_cents: 8000 }],
  advance: () => { const t = x.tenancy(); x.statement(t, '2025-01-01', '2025-12-31', [['cost', 240000], ['heating', 120000]]); return [t, { type: 'advance' }]; },
  index: () => { const t = x.tenancy({ start: '2024-01-01', rent_adjustment: 'index', table: 0 }); values.saveSetting(t.number, { index_base_month: '2023-12' }, me); return [t, { type: 'index' }]; },
};
const BEFORE = ['proposed', 'checked', 'sent', 'delivered'];
const STATUSES = { comparable: [...BEFORE, 'consented', 'partly_consented', 'rejected', 'expired'], agreement: [...BEFORE, 'consented', 'partly_consented', 'rejected'],
  modernization: BEFORE, advance: BEFORE, index: BEFORE };

const v = (number) => ({ version: store.rowOf(number).version });
async function reach(kind, status, ended) {
  x.setDay();
  const [t, body] = KINDS[kind]();
  const { number } = store.propose(t.number, body, me);
  if (status !== 'proposed') {
    const seen = await sender.preview(number, me);
    await sender.send(number, { ...v(number), fingerprint: seen.fingerprint }, me);
  }
  if (status === 'sent') progress.sent(number, v(number), me);
  if (!['proposed', 'checked', 'sent'].includes(status)) progress.receipt(number, v(number), me);
  if (['consented', 'rejected'].includes(status)) progress.consent(number, { ...v(number), outcome: status === 'rejected' ? 'rejected' : 'full' }, me);
  if (status === 'partly_consented') progress.consent(number, { ...v(number), outcome: 'partial', consented_cents: 72000 }, me);
  if (status === 'expired') { x.setDay('2027-05-03'); store.move(store.rowOf(number), 'expired', me); }
  if (ended) x.records.update('agreement', t.number, { version: t.row().version, terminated_on: '2026-12-26', terminated_by: 'landlord', end_on: '2026-12-31' }, me);
  assert.equal(store.rowOf(number).status, status, `${kind} ${status}`);
  return number;
}

/** What the dialog behind a button sends. */
async function press(number, button) {
  const call = async (url, body) => { const r = await fx.t.call(`/api/rent-adjustments/${number}/${url}`, { as: 'a@beispiel.de', role: 'admin', method: body ? 'POST' : 'GET', body }); return [r.status, await r.json()]; };
  const post = (url, more = {}) => call(url, { ...v(number), ...more });
  if (button === 'send') {
    const [status, seen] = await call('preview');
    const row = store.rowOf(number);
    return row.status === 'checked' && row.shipment ? [status, seen] : post('send', { fingerprint: seen.fingerprint });
  }
  const made = { sent: () => post('sent'), receipt: () => post('receipt'), 'sent-back': () => post('correct-sent', { sent_on: null }), 'receipt-back': () => post('correct-receipt', { received_on: null }),
    consent: () => post('consent', { outcome: 'full' }), discard: () => post('discard', { reason: 'Test' }), undo: () => post('undo'), rest: () => post('rest-settled'), termination: () => post('termination', { special: false }) };
  return made[button]();
}

for (const ended of [false, true]) {
  test(`jede Art in jedem Status hat einen Weg, den der Server annimmt${ended ? ', auch bei Mietende vor der Wirkung' : ''}`, async () => {
    fx.deliveries = [];
    for (const [kind, statuses] of Object.entries(STATUSES)) {
      for (const status of statuses) {
        const name = `${kind} ${status}${ended ? ' Mietende' : ''}`;
        const first = view.detail(await reach(kind, status, ended));
        const offered = buttons(first);
        assert.ok(offered.length, `${name}: kein Knopf`);
        // an open proposal of advances follows the data: once the tenancy ends it is discarded on opening
        const dropped = ended && kind === 'advance' && status === 'proposed';
        if (dropped) { assert.equal(first.status, 'discarded'); continue; }
        if (ended) {
          assert.equal(offered[0], 'discard', name);
          assert.ok(!offered.some((b) => ['send', 'sent', 'receipt', 'consent'].includes(b)), name);
          assert.equal(page.PropAdjustUI.nextStep(first), 'Tritt wegen des Mietendes nicht ein: verwerfen.', name);
        }
        for (const button of offered) {
          const number = await reach(kind, status, ended);
          const [code, out] = await press(number, button);
          assert.equal(code, 200, `${name}, ${button}: ${out.error}`);
        }
      }
    }
    delete fx.deliveries;
    x.setDay();
  });
}

test('Vereinbarung nach dem Zugang wartet auf die Zustimmung, ohne Frist und Klage', async () => {
  const number = await reach('agreement', 'delivered');
  const d = view.detail(number);
  assert.deepEqual([d.needs_consent, d.consent_until, d.sue_until], [true, null, null]);
  assert.deepEqual(buttons(d), ['consent', 'receipt-back', 'discard']);
  assert.equal(page.PropAdjustUI.nextStep(d), 'Auf die Zustimmung warten.');
  const refused = view.detail(await reach('agreement', 'rejected'));
  assert.doesNotMatch(page.PropAdjustUI.nextStep(refused), /klagen|Frist/);
  assert.equal(view.detail(await reach('modernization', 'delivered')).needs_consent, false);
});
