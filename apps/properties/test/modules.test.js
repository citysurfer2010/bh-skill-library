'use strict';
/** Every page belongs to exactly one module (components/modules.js): tabs, sidebar, phone menu and routes read that one list. */
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { APP, startApp } = require('./helpers');
const { MODULES, PAGES, pageOf, moduleOf } = require('../public/components/modules');
const paths = require('../public/components/prop-paths');

let app;
after(() => app?.close());

test('jede Ansicht hat ein Modul', () => {
  const lists = fs.readdirSync(path.join(APP, 'public/components')).filter((f) => /^prop-.*lists.*\.js$|^prop-ledger-list\.js$/.test(f))
    .flatMap((f) => [...fs.readFileSync(path.join(APP, 'public/components', f), 'utf8').matchAll(/PropLists\.([a-z_]+) =/g)].map((m) => m[1]));
  const home = fs.readFileSync(path.join(APP, 'public/components/pages/home-page.js'), 'utf8');
  const custom = [...home.match(/\(\{ buildings:[^}]*\}\)/)[0].matchAll(/([a-z]+):/g)].map((m) => m[1]);
  const behind = Object.values(paths.PANELS).map(([, list]) => list);
  assert.ok(lists.includes('ledger') && lists.includes('units'), 'the lists were read');
  for (const view of [...lists, ...custom, ...behind, 'statements', 'ledger', 'assign']) assert.ok(moduleOf(view), `Seite ohne Modul: ${view}`);
});

test('jede Seite steht einmal da, keine trägt den Namen ihres Moduls, Reiter öffnen die erste Unterseite', () => {
  assert.equal(new Set(PAGES.map((p) => p.id)).size, PAGES.length);
  assert.equal(new Set(PAGES.map((p) => p.path)).size, PAGES.length);
  for (const m of MODULES) for (const p of m.pages) assert.notEqual(p.title, m.title);
  assert.deepEqual(MODULES.map((m) => [m.title, m.pages[0].path]), [['Immobilien', '/units'], ['Vermietung', '/agreements'], ['Mieterkonten', '/ledger'], ['Nebenkosten', '/statements'], ['Zahlungen', '/payments']]);
  assert.equal(pageOf('assign').path, '/ledger/payments');
});

test('der Server liefert jede Seite und jedes Konto aus', async () => {
  app = await startApp();
  for (const url of [...PAGES.map((p) => p.path), '/ledger/RA-0001']) {
    const res = await app.call(url, { as: 'erika@beispiel.de', role: 'admin' });
    assert.equal(res.status, 200, url);
    assert.match(await res.text(), /id="page-host"/);
  }
});
