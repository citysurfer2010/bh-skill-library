'use strict';
/** The page "Staffel-Erinnerung" drawn without a browser: hint box, edit by the pencil only, deep links, no tables or style attributes. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function load(data, search = '?step=RA-0001:2027-01-01', seen = {}) {
  const modal = { head: {}, body: {}, foot: {}, destroy() { seen.destroyed = true; } };
  seen.modal = modal;
  const sandbox = { window: { addEventListener: (_t, fn) => { seen.popstate = fn; } }, location: { search }, history: { state: null, replaceState: (_s, _t, url) => { seen.url = url; } },
    BHRecordModal: { open: () => modal }, Toast: { show() {} }, URLSearchParams, Intl, PropPaths: { href: (_o, n) => `/properties/agreements/${n}` } };
  sandbox.PropApi = { rentConfirm: async (body) => { seen.sent = JSON.parse(JSON.stringify(body)); }, rentSettings: async () => data.settings, rentSteps: async () => data.steps, rentPreview: async (key) => ({ ...data.preview, asked: key }) };
  vm.createContext(sandbox);
  const run = (file) => vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'components', file), 'utf8'), sandbox);
  run('prop-common.js'); sandbox.PropUI = sandbox.window.PropUI;
  run('prop-rent-steps.js');
  return sandbox.window.PropRentSteps;
}

const DATA = { settings: { enabled: false, lead_days: 30, enabled_by: '', enabled_at: null },
  steps: { changed: [{ agreement: 'RA-0002', text: 'geändert' }], items: [{ key: 'RA-0001:2027-01-01', agreement: 'RA-0001', tenants: 'Erika <Mustermann>', date: '2027-01-01', old_total_cents: 90000, total_cents: 95000, label: 'Geplant am 02.12.2026', shipment: 'VS-0001', case_ref: 'V000001', state: 'planned', hint: 'Ein Hinweis', confirm: 'f', to: ['erika@beispiel.de'], mail: { to: ['Erika <erika@beispiel.de>'], subject: 'Betreff der Stufe', html: '<p>Ganzer Text, IBAN DE89 3704 0044 0532 0130 00</p>' } }], next_run: { when: 'heute', items: ['RA-0001 ab 01.01.2027'] } },
  preview: { key: 'RA-0001:2027-01-01', agreement: 'RA-0001', date: '2027-01-01', subject: 'Neue Miete', to: ['Erika <erika@beispiel.de>'], html: '<p>Guten Tag</p>', problem: '' } };

test('the page shows switch, next stages and the preview of the linked stage', async () => {
  const page = load(DATA);
  const data = await page.load();
  assert.equal(data.preview.asked, 'RA-0001:2027-01-01');
  const host = { querySelector: () => null };
  page.view(host, data, async () => {});
  const html = host.innerHTML;
  for (const part of ['Aus: Es wird nichts verschickt', 'aria-label="Bearbeiten"', '01.01.2027 · Erika &lt;Mustermann&gt;', 'Geplant am 02.12.2026 · VS-0001', '/properties/rent-steps?step=RA-0001%3A2027-01-01',
    '/dispatch/s/VS-0001', '/cases/c/V000001', 'Vorschau der E-Mail', 'RA-0001, ab 01.01.2027', 'E-Mails prüfen (1)', 'An erika@beispiel.de', 'class="pr-step-on"', '<p>Guten Tag</p>', 'Erika &lt;erika@beispiel.de&gt;']) assert.ok(html.includes(part), part);
  assert.doesNotMatch(html, /style=|<table|type="checkbox"|data-save|Stimmt so|Alle geprüft/);
});

test('„Stimmt so“ stands only below the full text in the preview, with the fingerprint of that answer', async () => {
  const seen = {};
  const page = load({ ...DATA, preview: { ...DATA.preview, confirm: 'p1' } }, undefined, seen);
  const host = { querySelector: () => ({}) , set innerHTML(v) { this.html = v; } };
  host.querySelector = (sel) => (sel === '[data-switch]' ? null : {});
  page.view(host, await page.load(), async () => {});
  const [list, preview] = host.html.split('data-preview');
  assert.ok(!list.includes('Stimmt so'));
  assert.ok(preview.indexOf('<p>Guten Tag</p>') >= 0 && preview.indexOf('<p>Guten Tag</p>') < preview.indexOf('Stimmt so'));
  host.onclick({ target: { closest: (sel) => (sel === '[data-confirm]' ? {} : null) } });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen.sent, { items: [{ key: 'RA-0001:2027-01-01', fingerprint: 'p1' }] });
});

test('?modal=review shows every mail to be confirmed in full; „Alle geprüft“ sends the fingerprints of those texts', async () => {
  const second = { ...DATA.steps.items[0], key: 'RA-0002:2027-02-01', agreement: 'RA-0002', date: '2027-02-01', confirm: 'g', mail: { to: ['Max <max@beispiel.de>'], subject: 'Zweite', html: '<p>Zweiter ganzer Text</p>' } };
  const seen = {};
  const page = load({ ...DATA, steps: { ...DATA.steps, items: [DATA.steps.items[0], second] } }, '?modal=review', seen);
  page.view({ querySelector: () => null }, await page.load(), async () => {});
  const { head, body, foot } = seen.modal;
  assert.match(head.innerHTML, /E-Mails prüfen \(2\)/);
  for (const part of ['<p>Ganzer Text, IBAN DE89 3704 0044 0532 0130 00</p>', '<p>Zweiter ganzer Text</p>', 'Betreff der Stufe', 'Max &lt;max@beispiel.de&gt;']) assert.ok(body.innerHTML.includes(part), part);
  assert.ok(foot.innerHTML.includes('Abbrechen') && foot.innerHTML.includes('Alle geprüft'));
  assert.doesNotMatch(body.innerHTML + foot.innerHTML, /checkbox|style=/);
  foot.onclick({ target: { closest: (sel) => (sel === '[data-all]' ? {} : null) } });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(seen.sent, { items: [{ key: 'RA-0001:2027-01-01', fingerprint: 'f' }, { key: 'RA-0002:2027-02-01', fingerprint: 'g' }] });
  assert.deepEqual([seen.destroyed, seen.url], [true, '/properties/rent-steps']);
});
