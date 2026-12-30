'use strict';
/**
 * After a successful send: the sent PDFs and a proof of dispatch go into the DMS as outgoing post. Repeatable and never twice:
 * every file has a fixed key, the DMS answers a known key with the document it has. A PDF that came from the DMS is only linked.
 * The DMS being away changes nothing about the dispatch: the archive stays "open" and is made up for (jobs.js).
 */
const { getDb, addEvent } = require('./db');
const apps = require('./apps');
const files = require('./files');
const proof = require('./proof');
const settings = require('./settings');
const shipments = require('./shipments');
const { SENT } = require('./rules');
const caseLink = require('./case-link');
const receipt = require('./receipt-entry');
const { amountText, day, berlinDay } = require('./format');

const flights = new Map(); // shipment number → promise: two callers never file at the same time

function category(s) {
  if (s.kind === 'Nebenkostenabrechnung') return { main_cat: 'immobilien', doc_type: 'operating_costs' };
  if (s.kind === 'Kündigung' && s.unit_key) return { main_cat: 'immobilien', doc_type: 'termination' };
  return { main_cat: 'sonstiges_main', doc_type: '' };
}

function filing(all, sentAt) {
  const { s, recipients } = all; const first = recipients[0] || {};
  return {
    ...category(s), doc_date: berlinDay(sentAt), period_from: s.period_from, period_to: s.period_to, tenant: s.tenant || undefined, recipient: { contact: first.contact || '', name: recipients.map((r) => r.name).join(', ') },
    unit: s.unit_key ? { ref: s.unit_key, label: s.context } : null, case_ref: s.case_ref, amount_cents: s.amount_cents,
    summary: [`Ausgehende Post ${s.number}, versendet am ${day(sentAt)}`, amountText(s.amount_cents), s.period_from && s.period_to && `Zeitraum ${day(s.period_from)} bis ${day(s.period_to)}`, s.context, s.case_ref && `Vorgang ${s.case_ref}`].filter(Boolean).join(' · '),
  };
}

async function file(user, body) {
  const out = await apps.call('dms', 'POST', '/documents/filed', user, body);
  if (!/^D\d{6}$/.test(out.number)) throw new Error('Das DMS nennt keine Dokumentnummer');
  return out.number;
}

async function store(number, user) {
  let all = shipments.load(number); const { s } = all;
  const sent = all.deliveries.filter((d) => SENT.has(d.state));
  if (!sent.length || all.deliveries.some((d) => d.state === 'läuft')) return;
  const stamp = files.sha256(Buffer.from(JSON.stringify(sent.map((d) => [d.id, d.state, d.tracking, d.delivered_at])))).slice(0, 16);
  if (s.archive_state !== 'done' || s.proof_stamp !== stamp || all.attachments.some((a) => !a.document_ref)) {
    shipments.update('shipments', s.id, { archive_state: 'open' });
    try {
      const sentAt = sent.map((d) => d.sent_at).sort()[0]; const meta = filing(all, sentAt);
      for (const a of all.attachments.filter((x) => !x.document_ref)) {
        const ref = await file(user, { ...meta, key: `dispatch:${s.number}:${a.sha256.slice(0, 16)}`, file_name: a.name, title: a.main ? s.title : `${s.title} · ${a.name.replace(/\.pdf$/i, '')}`, base64: files.read(a).toString('base64') });
        shipments.update('attachments', a.id, { document_ref: ref });
      }
      all = shipments.load(number);
      const delivered = sent.some((d) => d.state === 'zugestellt');
      const bytes = await proof.build(all, settings.get().sender);
      const ref = await file(user, { ...meta, beside: all.attachments.find((a) => a.main)?.document_ref, amount_cents: null, doc_type: '', key: `dispatch:${s.number}:proof:${stamp}`, file_name: `Versandnachweis ${s.number}.pdf`,
        title: `Versandnachweis ${s.title}${delivered ? ' (Zustellung)' : ''}`, base64: bytes.toString('base64') });
      shipments.update('shipments', s.id, { archive_state: 'done', archive_error: '', proof_ref: ref, proof_stamp: stamp });
      addEvent(s.id, 'system', `Im DMS archiviert (Nachweis ${ref})`);
    } catch (e) {
      shipments.update('shipments', s.id, { archive_error: String(e.message).slice(0, 300) });
      return;
    }
  }
  await caseLink.note(number, user).catch((e) => console.error(`[dispatch] Vorgang zu ${number}: ${e.message}`));
}

/** Never throws: the dispatch stays valid whatever happens here. */
function after(number, user) {
  if (!flights.has(number)) {
    // the day of receipt does not depend on the DMS
    const flight = store(number, user).catch((e) => console.error(`[dispatch] Archiv ${number}: ${e.message}`))
      .then(() => receipt.enter(number, user)).finally(() => flights.delete(number));
    flights.set(number, flight);
  }
  return flights.get(number);
}

async function catchUp() {
  const open = getDb().prepare("SELECT s.number, max(d.actor) AS actor FROM shipments s JOIN deliveries d ON d.shipment_id = s.id WHERE d.state IN ('gesendet', 'zugestellt') GROUP BY s.id").all();
  for (const o of open) await after(o.number, { email: o.actor });
}

module.exports = { after, catchUp, category };
