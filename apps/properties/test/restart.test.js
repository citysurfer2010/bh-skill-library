'use strict';
/** Restart: data and history survive a new process on the same DATA_DIR; the schema can run again. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { APP, tmpDir } = require('./helpers');

const dir = tmpDir();
const run = (code) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '-e', code], { cwd: APP, env: { ...process.env, DATA_DIR: dir } }).toString();

test('Daten und Verlauf überstehen einen Neustart', () => {
  run(`require('./lib/records').create('property', { name: 'WEG Beispiel' }, { email: 'a@beispiel.de' })`);
  const out = JSON.parse(run(`const r = require('./lib/records'); console.log(JSON.stringify(r.get('property', 'P-0001')))`));
  assert.equal(out.name, 'WEG Beispiel');
  assert.equal(out.events.at(-1).kind, 'create');
});
