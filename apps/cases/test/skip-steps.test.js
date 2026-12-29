'use strict';
/** A caller that covers template steps with cases of its own names them: they are not created as sub cases. */
process.env.DATA_DIR = require('./helpers').tmpDir();
const { test } = require('node:test');
const assert = require('node:assert/strict');
const cases = require('../lib/cases');
const tasks = require('../lib/tasks');

const me = { email: 'erika@beispiel.de', role: 'admin', via: 'api' };
const steps = (skip_steps) => cases.create({ type: 'rental', title: 'Neuvermietung Musterstraße 3a', assignee_kind: 'me', ...(skip_steps ? { skip_steps } : {}) }, me).children.map((c) => c.title);

test('skip_steps lässt genau die genannten Schritte aus', () => {
  const all = steps();
  assert.ok(all.includes('Kündigung bestätigen'));
  assert.deepEqual(steps(['Kündigung bestätigen', 'Übergabe mit Protokoll']), all.filter((t) => !['Kündigung bestätigen', 'Übergabe mit Protokoll'].includes(t)));
});

test('die Entwurfsnummer einer Aktion sieht nur, wer sie angelegt hat', () => {
  const number = cases.create({ type: 'rental', title: 'Entwurf', assignee_kind: 'me' }, me).number;
  const own = tasks.add(number, { kind: 'mail', title: 'E-Mail senden', draft_id: 'r7' }, me).tasks.open.find((t) => t.kind === 'mail');
  assert.equal(own.draft_id, 'r7');
  const seen = cases.comment(number, { text: 'x' }, { email: 'max@beispiel.de', role: 'admin', via: 'api' }).tasks.open.find((t) => t.kind === 'mail');
  assert.deepEqual([seen.own, 'draft_id' in seen], [false, false]);
});
