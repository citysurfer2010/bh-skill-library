'use strict';
/**
 * The one way that sends without a click: the e-mail before a rent step (BH Immobilien). Narrow on purpose:
 *  - the caller names only a stage ("RA-0001:2027-01-01"). Text, recipients and the sending mailbox come from BH Immobilien, which
 *    answers only while its switch is on and its own run has claimed the stage;
 *  - fixed kind, e-mail only, one shipment per stage, visible here with history, proof of dispatch and DMS filing like any other;
 *  - then the ordinary send (lib/send.js): exactly once, an unclear outcome is never repeated on its own.
 */
const { getDb, nowIso, addEvent } = require('./db');
const { fail } = require('./errors');
const apps = require('./apps');
const shipments = require('./shipments');
const send = require('./send');
const render = require('./pdf-text');
const markup = require('./mail-markup');
const { latest, status, AUTO } = require('./rules');
const { setTimeout: sleep } = require('timers/promises');

const KEY = /^(RA-\d{4,}):(\d{4}-\d{2}-\d{2})$/;
const AUTHOR = 'Automatisch (Staffel-Erinnerung)';
const flights = new Map(); // key → promise: two callers never prepare the same stage at once

/** The same words as in the e-mail, as the PDF every shipment carries (its file name holds the mark "Nachsehen" searches for). */
const pdf = (n) => render([[n.subject, 12, true], [''], ...markup.toText(n.body).split('\n').map((l) => [l])]);
const same = (all, n) => all.s.subject === n.subject && all.s.body === n.body.trim()
  && JSON.stringify(all.recipients.map((r) => r.email)) === JSON.stringify(n.recipients.map((r) => r.email));

/** What the stored deliveries say → { state: sent | failed | unclear | discarded, shipment, reason, sent_at } | null (nothing tried) */
function outcome(number) {
  const { s, recipients, attachments, deliveries } = shipments.load(number);
  if (s.discarded_at) return { state: 'discarded', shipment: number, reason: 'Die Sendung wurde in BH Versand verworfen.' };
  // the status of the shipment counts: a person may have corrected the address and sent it by hand
  if (['Versendet', 'Zugestellt'].includes(status(s, recipients, attachments, deliveries))) {
    return { state: 'sent', shipment: number, sent_at: deliveries.map((d) => d.sent_at).filter(Boolean).sort().pop() };
  }
  const now = [...latest(deliveries).values()].filter((d) => d.state !== 'geplant');
  if (!now.length) return null;
  const failed = now.find((d) => d.state === 'fehlgeschlagen');
  if (failed) return { state: 'failed', shipment: number, reason: failed.error };
  return { state: 'unclear', shipment: number, reason: 'Der Ausgang ist offen: bitte in BH Versand nachsehen.' };
}

const BUSY_TRIES = 60;
/** Somebody else is sending right now: wait for that run, then start ours. */
async function startWhenFree(user, input) {
  for (let i = 0; ; i += 1) {
    try { return await send.start(user, input); } catch (e) {
      if (e.code !== 'busy' || i >= BUSY_TRIES) throw e;
      await Promise.race([send.delivered(), sleep(1000, undefined, { ref: false })]);
    }
  }
}

async function prepare(key, caller) {
  const n = await apps.get('properties', `/rent-steps/notice?key=${encodeURIComponent(key)}`, caller);
  if (n.key !== key || !n.sender || !n.subject || !n.body || !n.recipients?.length || n.recipients.some((r) => !r.email)) throw fail('BH Immobilien liefert keine vollständige Erinnerung', 502);
  const user = { email: n.sender, name: AUTHOR, role: 'admin', via: 'auto' };
  const external = `${AUTO}${key}`;
  let number = getDb().prepare('SELECT number FROM shipments WHERE external_key = ?').get(external)?.number;
  if (number) {
    const done = outcome(number);
    // sent, unclear or discarded stays as it is; only a certain failure is tried again
    if (done && done.state !== 'failed') return done;
    if (!same(shipments.load(number), n)) return { state: 'failed', shipment: number, reason: 'Die noch nicht versendete Sendung weicht von den heutigen Angaben ab: bitte in BH Versand prüfen.' };
  } else {
    const day = key.slice(-10).split('-').reverse().join('.');
    number = (await shipments.create({ external_key: external, title: `Staffel-Erinnerung ${n.agreement} ab ${day}`, kind: 'Sonstiges', subject: n.subject, body: n.body, body_format: 'markup',
      context: n.context, unit_key: n.unit_key, tenant: n.recipients.map((r) => r.name).join(', ').slice(0, 80), recipients: n.recipients, email_on: true, post_on: false, registered: 'none',
      attachments: [{ name: `Mietanpassung ab ${day}.pdf`, base64: (await pdf(n)).toString('base64') }] }, user)).number;
  }
  const { s } = shipments.load(number);
  shipments.update('shipments', s.id, { reviewed_by: AUTHOR, reviewed_at: nowIso(), version: s.version + 1, updated_at: nowIso() });
  addEvent(s.id, user.email, `Ohne Klick freigegeben: Staffel-Erinnerung, in BH Immobilien von ${n.sender} eingeschaltet`);
  try {
    await startWhenFree(user, { items: [{ number, version: s.version + 1 }], channels: ['email'] });
  } catch (e) {
    if (!e.status) throw e;
    return { state: 'failed', shipment: number, reason: e.message }; // refused before anything was sent
  }
  await send.delivered();
  return outcome(number) || { state: 'failed', shipment: number, reason: 'Nicht gesendet, siehe Verlauf der Sendung.' };
}

async function deliver(input, caller) {
  const key = String(input.key || '');
  if (!KEY.test(key) || Object.keys(input).length !== 1) throw fail('Nur key wie RA-0001:2027-01-01');
  if (!flights.has(key)) flights.set(key, prepare(key, caller).finally(() => flights.delete(key)));
  return flights.get(key);
}

module.exports = { send: deliver };
