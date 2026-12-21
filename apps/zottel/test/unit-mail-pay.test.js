'use strict';
/** Payable documents from mails the invoice run did not give to finance (21.12.2026): once per document, never twice. */
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const f = require('./mail-fixture');

const { ME, world, mail, pdf, pass, follow, settle, row, invoices } = f;
f.setup(test);
const payable = { payable: true };
/** Scanned invoice with a subject the invoice search does not know. */
async function scanned(id, extra = {}) { mail(id, { subject: 'Muster', ...extra }); await pass(); settle(id, 'filed', payable); }

test('a scanned invoice goes to finance with the file, once', async () => {
  await scanned('p1');
  await follow(3); await follow(); await pass();
  assert.equal(world.payments.length, 1);
  const [b] = world.payments;
  assert.deepEqual([b.source, b.source_ref, b.source_title, b.file.mime, Buffer.from(b.file.base64, 'base64').toString()], ['mail', world.posts[0].body.source_ref, 'Muster', 'application/pdf', '%PDF-1.4 p1.pdf']);
});

test('the handover worked but the note is missing: finance says duplicate, one order only', async () => {
  await scanned('p2'); await follow(3);
  f.getDb().exec("DELETE FROM invoice_seen WHERE source IN ('pay', 'pay-mail')");
  f.getDb().exec('DELETE FROM mail_docs'); f.getDb().exec("DELETE FROM invoice_seen WHERE source = 'dms'");
  world.mails.get('p2').labels.clear(); world.docs = {};
  await pass(); settle('p2', 'filed', payable); await follow(3);
  assert.equal(world.payments.length, 2); assert.equal(world.payments[0].source_ref, world.payments[1].source_ref); assert.equal(world.orders.size, 1);
});

test('what the invoice run gave to finance is not given again; and the other way round', async () => {
  mail('r1', { invoiceHit: true }); await invoices.run(ME); await pass(); settle('r1', 'filed', payable); await follow(3);
  assert.equal(world.payments.length, 1, 'the text of the mail only'); assert.equal(world.payments[0].file, undefined);
  assert.equal(world.posts[0].body.payment_id, 1, 'the DMS gets the order as a reference');
  await scanned('r2'); await follow(3); world.mails.get('r2').invoiceHit = true;
  await invoices.run(ME);
  assert.equal(world.payments.length, 2, 'the invoice run leaves a mail alone whose file finance has');
});

test('the invoice run still has its own tries: wait for it', async () => {
  mail('v', { invoiceHit: true }); world.finance = 'down'; await invoices.run(ME); world.finance = 'ok';
  await pass(); settle('v', 'filed', payable); await follow(3);
  assert.equal(world.payments.length, 1); assert.equal(row('v').payWait, true);
  await invoices.run(ME); await follow(); assert.equal(world.payments.length, 2);
});

test('several documents in one file, or two invoices in a mail finance knows: a hint, nothing guessed', async () => {
  mail('two', { subject: 'Muster' }); await pass(); settle('two', 'filed', payable);
  world.docs.two.push({ ...world.docs.two[0], number: 'D9' }); await follow(3);
  assert.equal(world.payments.length, 0); assert.match(f.store.view(ME).review.mails[0].reason, /Rechnung bitte prüfen: In „two\.pdf“ stecken mehrere Dokumente/);
  mail('inv', { invoiceHit: true, attachments: [pdf('a.pdf'), pdf('b.pdf')] }); await invoices.run(ME); await pass(); settle('inv', 'filed', payable); await follow(3);
  assert.equal(world.payments.length, 1); assert.match(row('inv').hint, /mehrere Rechnungen/);
});

test('finance sees no invoice, or stays broken: visible hint', async () => {
  world.finance = 'not_invoice'; await scanned('n'); await follow(3);
  assert.match(row('n').hint, /Rechnung bitte prüfen/);
  world.finance = 'down'; await scanned('e');
  await follow(3); assert.equal(row('e').code, 'finance_error'); await follow(); await follow(); await follow();
  assert.equal(world.payments.length, 4); assert.match(row('e').hint, /finance_error/);
});

test('a TIFF goes as PDF; an order that is a text invoice goes with the mail PDF, once', async () => {
  const bytes = await sharp({ create: { width: 600, height: 800, channels: 3, background: '#ffffff' } }).tiff().toBuffer();
  await scanned('tif', { attachments: [{ name: 'Scan.tif', mime: 'image/tiff', bytes }] }); await follow(3);
  assert.deepEqual([world.payments[0].file.name, world.payments[0].file.mime], ['Scan.pdf', 'application/pdf']);
  mail('text', { subject: 'Muster', attachments: [], labels: ['DMS/Ablegen'] }); await pass(); settle('text', 'filed', payable); await follow(3); await follow();
  assert.equal(world.payments.length, 2); assert.equal(world.payments[1].source_ref, world.posts.at(-1).body.source_ref);
});

test('a handover that broke off is never sent again blindly: "Rechnung bitte prüfen"', async () => {
  const { mark } = require('../lib/seen');
  // the invoice run broke off during the call: the marker is still there
  mail('br', { invoiceHit: true }); mark(ME, 'sending', 'br', 'sending');
  await invoices.run(ME);
  assert.equal(world.payments.length, 0); assert.equal(invoices.settings(ME).lastResult.check, 1);
  await pass(); settle('br', 'filed', payable); await follow(3); await invoices.run(ME);
  assert.equal(world.payments.length, 0); assert.match(row('br').hint, /unterbrochen/);
  assert.deepEqual(require('../lib/seen').unclear(ME), ['br']);
  // the handover of a file broke off: neither the file nor the text of the mail goes out again
  mail('fi', { subject: 'Muster' }); await pass();
  mark(ME, 'sending', world.posts.at(-1).body.source_ref, 'sending');
  settle('fi', 'filed', payable); await follow(3);
  world.mails.get('fi').invoiceHit = true; await invoices.run(ME);
  assert.equal(world.payments.length, 0); assert.match(row('fi').hint, /Rechnung bitte prüfen/);
});

test('the marker is written before finance is asked and gone after its answer, also after an error', async () => {
  const { interrupted } = require('../lib/seen');
  const finance = require('../lib/finance-client'); const real = finance.hand; const during = [];
  finance.hand = async (...a) => { during.push(interrupted(ME, a[2].source_ref.split(':')[1] || a[2].source_ref)); return real(...a); };
  try {
    world.finance = 'down'; mail('e1', { invoiceHit: true }); await invoices.run(ME);
    world.finance = 'ok'; await scanned('e2'); await follow(3);
  } finally { finance.hand = real; }
  assert.ok(during.length >= 2 && during.every(Boolean));
  assert.equal(interrupted(ME, 'e1'), false); assert.equal(interrupted(ME, 'e2'), false);
});

test('invoice run and document handover of one person never overlap', async () => {
  const finance = require('../lib/finance-client'); const real = finance.hand; let open = 0; let most = 0;
  finance.hand = async (...a) => { open += 1; most = Math.max(most, open); await new Promise((r) => setTimeout(r, 30)); try { return await real(...a); } finally { open -= 1; } };
  try {
    await scanned('l1'); mail('l2', { invoiceHit: true, attachments: [] });
    await Promise.all([follow(3), invoices.run(ME)]);
  } finally { finance.hand = real; }
  assert.equal(world.payments.length, 2); assert.equal(most, 1);
});
