'use strict';
/** Old stock against the real BH Finanzen (own process, own database): payment cases with linked payments and old fields. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { tmpDir, startApp } = require('./helpers');

process.env.DATA_DIR = tmpDir();
const FINANCE = path.join(__dirname, '..', '..', 'finance');
// needs BH Finanzen with its packages next to this app; a test container with only this app has none
const installed = (() => { try { require.resolve('express', { paths: [FINANCE] }); return true; } catch { return false; } })();
const run = (name, fn) => test(name, async (t) => (installed ? fn() : t.skip('BH Finanzen ist hier nicht installiert')));
const financeData = tmpDir();
const secretFile = path.join(process.env.DATA_DIR, 'act-as');
fs.writeFileSync(secretFile, 's'.repeat(48));
const IBAN = 'DE02120300000000202051';
const me = { email: 'erika@beispiel.de', role: 'admin' };
let child; let t; let cases; let view; let load; let ids;

const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
before(async () => {
  if (!installed) return;
  const env = { ...process.env, DATA_DIR: financeData, BH_ACT_AS_FILE: secretFile };
  // invoices that were in BH Finanzen before the cases knew payments
  ids = JSON.parse(execFileSync(process.execPath, ['-e', `require('./lib/db').getDb().prepare("INSERT INTO accounts (name, scope, updated_at) VALUES ('Giro', 'haushalt', '2026-12-01')").run(); const p = require('./lib/payments');
    const add = (n, amount) => p.create({ source: 'upload', payee: 'Muster Sanitär', iban: '${IBAN}', amount_cents: amount, invoice_no: 'R-' + n }, 'x').id;
    const out = [add(1, 10000), add(2, 20000), add(3, 30000), add(4, 40000)]; p.setStatus(out[3], 'paid', { on: '2026-12-01', by: 'x' }); console.log(JSON.stringify(out));`], { cwd: FINANCE, env }).toString());
  const port = await freePort();
  child = spawn(process.execPath, ['server.js'], { cwd: FINANCE, env: { ...env, PORT: String(port), HOST: '127.0.0.1' }, stdio: 'ignore' });
  Object.assign(process.env, { BH_ACT_AS_FILE: secretFile, BH_FINANCE_URL: `http://127.0.0.1:${port}` });
  for (let i = 0; i < 100; i += 1) { try { await fetch(`http://127.0.0.1:${port}/health`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  cases = require('../lib/cases'); view = require('../lib/view'); ({ load } = require('../lib/access'));
  t = await startApp();
});
after(async () => { await t?.close(); child?.kill(); require('../lib/db').closeDb(); });

const page = async (url, method = 'GET', body) => { const r = await t.call(`/api${url}`, { method, body, as: me.email, role: 'admin' }); return { status: r.status, body: await r.json() }; };
const old = (links, fields = {}) => {
  const c = cases.create({ title: 'Handwerker zahlen', type: 'payment', assignee_kind: 'me', links: links.map((id) => ({ kind: 'payment', ref: String(id) })) }, me);
  require('../lib/db').getDb().prepare('UPDATE cases SET fields = ? WHERE id = ?').run(JSON.stringify(fields), load(c.number, me).id);
  return c;
};
const status = (c) => view.detail(load(c.number, me), me).status;

run('one linked open payment is taken over when first read, unconfirmed, and is not prepared a second time', async () => {
  const c = old([ids[0]], { amount: 10000, counterparty: 'Muster Sanitär' });
  const s = await page(`/cases/${c.number}/payment`);
  assert.equal(s.status, 200);
  assert.deepEqual([s.body.order.id, s.body.linked, s.body.confirmed, s.body.all.length], [ids[0], true, false, 1]);
  assert.equal((await page(`/cases/${c.number}/payment`, 'PUT', { payee: 'Muster Sanitär', iban: IBAN, amount_cents: 10000 })).status, 409);
});

run('several linked payments: all shown, each with its own code, done only when all are paid', async () => {
  const c = old([ids[1], ids[2], ids[3]]);
  const s = (await page(`/cases/${c.number}/payment`)).body;
  assert.deepEqual(s.all.map((x) => [x.order.id, x.order.status]), [[ids[1], 'open'], [ids[2], 'open'], [ids[3], 'paid']]);
  for (const x of s.all.filter((a) => a.order.status === 'open')) {
    assert.equal((await page(`/cases/${c.number}/payment/confirm`, 'POST', { seen: x.seen, finance_id: x.order.id })).status, 200);
    assert.equal((await page(`/cases/${c.number}/payment/qr?finance_id=${x.order.id}`)).status, 200);
  }
  assert.equal((await page(`/cases/${c.number}/payment/paid`, 'POST', { on: '2026-12-20', finance_id: ids[1] })).status, 200);
  assert.notEqual(status(c), 'done');
  await page(`/cases/${c.number}/payment/paid`, 'POST', { on: '2026-12-20', finance_id: ids[2] });
  assert.equal(status(c), 'done');
});

run('old fields without a link fill the form', async () => {
  const c = old([], { amount: 1234, counterparty: 'Muster Sanitär' });
  assert.deepEqual((await page(`/cases/${c.number}/payment`)).body.prefill, { amount_cents: 1234, payee: 'Muster Sanitär' });
});
