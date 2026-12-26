'use strict';
/** What the pages of the rent adjustments ask in addition: the view „Erledigen“, the row behind one adjustment, the outlook before a receipt. */
const x = require('./adjust-fixtures');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const store = require('../lib/adjust-store');
const view = require('../lib/adjust-view');
const sender = require('../lib/adjust-send');
const progress = require('../lib/adjust-progress');

before(x.setup);
after(x.teardown);

test('Erledigen, Zeile am Vorgang und Vorschau des Zugangs', async () => {
  const t = x.tenancy();
  const { number } = store.propose(t.number, { type: 'comparable' }, x.me);
  const ver = () => ({ version: store.rowOf(number).version });
  const p = await sender.preview(number, x.me);
  await sender.send(number, { version: p.version, fingerprint: p.fingerprint }, x.me);
  assert.ok(view.list({ view: 'todo' }).items.some((r) => r.number === number), 'freigegeben, noch nicht verschickt');
  const one = view.detail(number);
  assert.deepEqual([one.tenants, one.place, one.blockers], ['Erika Mustermann', 'Musterstadt', []]);
  const out = progress.outlook(number, '2026-12-26');
  assert.deepEqual([out.effective_on, out.consent_until, out.blocked], ['2027-03-01', '2027-03-01', null]);
  assert.equal(store.rowOf(number).status, 'checked', 'die Vorschau schreibt nichts');
  assert.throws(() => progress.outlook(number, '2027-01-05'), /nicht in der Zukunft/);
  progress.receipt(number, ver(), x.me);
  assert.ok(!view.list({ view: 'todo' }).items.some((r) => r.number === number));
  progress.consent(number, { ...ver(), outcome: 'rejected' }, x.me);
  assert.ok(view.list({ view: 'todo' }).items.some((r) => r.number === number));
});
