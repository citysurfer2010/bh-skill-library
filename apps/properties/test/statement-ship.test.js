'use strict';
/** The open statement dialog after BH Versand wrote into the statement (public/components/prop-statement-ship.js), without a browser. */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'components', 'prop-statement-ship.js'), 'utf8');

/** held: the version on screen, stored: the version in the app. → { drawn, loaded } after `times` calls of follow(). */
async function follow({ held, stored, times = 1, redraws = true }) {
  const calls = { drawn: 0, loaded: 0 };
  const state = { status: { letter: { shipment: 'VS-0001' } }, p: { released: true, statement: { number: 'NK-0001', version: held } } };
  // BH Versand answers without saying whether anybody wrote: somebody else may have done it already
  const PropSend = { record: async () => null, load: async () => { calls.loaded += 1; return { kind: 'sent', number: 'VS-0001', lines: [] }; } };
  const context = vm.createContext({ window: {}, PropSend, PropApi: { get: async () => ({ version: stored }) } });
  vm.runInContext(source, context);
  const link = { state, here: () => true, render: () => {}, changed: async () => { calls.drawn += 1; if (redraws) state.p.statement.version = stored; } };
  for (let i = 0; i < times; i += 1) await context.window.PropStatementShip.follow(link);
  return calls;
}

test('another writer changed the statement: drawn anew', async () => {
  assert.deepEqual(await follow({ held: 3, stored: 4 }), { drawn: 1, loaded: 0 });
});

test('same version: only the state of the shipment is shown', async () => {
  assert.deepEqual(await follow({ held: 4, stored: 4 }), { drawn: 0, loaded: 1 });
});

test('a page that stays on the old version is not drawn in circles', async () => {
  assert.deepEqual(await follow({ held: 3, stored: 4, times: 3, redraws: false }), { drawn: 1, loaded: 2 });
});
