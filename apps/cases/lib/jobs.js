'use strict';
/** Every 15 minutes: new mails (lib/mail.js, lib/mail-intake.js), new documents (lib/doc-intake.js) and open payments that BH Finanzen may have recognised as paid. */
const { getDb } = require('./db');
const people = require('./people');
const mail = require('./mail');
const intake = require('./mail-intake');
const documents = require('./doc-intake');
const payment = require('./payment');

const EVERY_MS = 15 * 60_000;
let busy = false;

async function run() {
  if (busy) return;
  busy = true;
  try {
    for (const { email } of people.admins()) {
      for (const step of [mail.check, intake.run, documents.run]) try { await step(email); } catch (e) { console.error(`[cases] E-Mails und Dokumente: ${e.message}`.slice(0, 200)); }
    }
    const open = getDb().prepare('SELECT DISTINCT c.number, c.created_by FROM case_payments p JOIN cases c ON c.id = p.case_id WHERE p.paid_on IS NULL').all();
    for (const c of open) {
      try { await payment.state(c.number, { email: c.created_by, role: 'admin', via: 'job' }); } catch (e) { console.error(`[cases] Zahlung ${c.number}: ${e.message}`.slice(0, 200)); }
    }
  } finally { busy = false; }
}

function start() {
  setTimeout(() => run().catch(() => {}), 60_000).unref();
  setInterval(() => run().catch(() => {}), EVERY_MS).unref();
}

module.exports = { run, start };
