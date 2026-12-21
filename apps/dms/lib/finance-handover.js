'use strict';
/**
 * Invoices and reminders go to finance (Zahlungen); finance decides itself whether something is still to be paid. The state „handed over“
 * is kept on the document (finance_sent), so a failed hand-over is made up for in a later run (3 tries) and a handed one is never sent twice.
 * Documents that came by mail (channel mail, mail_id) are never handed over here, Zottel does that. Uploads (channel upload) go like the inbox, once (finance_sent). The payload carries `confidential`; finance does not evaluate it yet (LIMITATIONS.md).
 */
const { getDb } = require('./db');
const apps = require('./apps');
const docTypes = require('./doc-types');
const links = require('./links');
const documents = require('./documents');
const filing = require('./filing');

const MAX_TRIES = 3;

/** A failed try is counted; at the last one the document says so, nobody should have to look into logs */
function failed(d, e) {
  getDb().prepare('UPDATE documents SET finance_tries = finance_tries + 1 WHERE id = ?').run(d.id);
  if (Number(d.finance_tries || 0) + 1 >= MAX_TRIES) documents.addHint(d.id, `Übergabe an Finanzen fehlgeschlagen: ${e.message}`.slice(0, 300));
}

/** d = document with its fields, pdf = the file → d (finance_sent set on success) */
async function send(user, d, pdf) {
  if (d.finance_sent || d.channel === 'mail' || d.mail_id || !docTypes.isPayable(d.doc_type)) return d; // mail documents: only Zottel hands them over
  const sourceRef = d.original_id || d.drive_id;
  try {
    const out = await apps.handInvoice(user, { source: 'drive', source_ref: sourceRef, source_title: d.title || d.file_name, source_url: d.drive_url, confidential: !!d.confidential,
      file: { name: filing.fileName({ ...d, links: links.list(d.id) }), mime: 'application/pdf', base64: pdf.toString('base64') } });
    const paymentId = out.id || out.payment?.id;
    if (paymentId) links.add(d.id, { kind: 'payment', ref: String(paymentId), label: `Zahlung ${paymentId}` });
    getDb().prepare('UPDATE documents SET finance_sent = 1 WHERE id = ?').run(d.id);
  } catch (e) { failed(d, e); }
  return d;
}

/** Filed documents of the inbox whose hand-over failed: try again (a few per run), file loaded with `load(user, { id, name })` */
async function catchUp(user, load) {
  const types = docTypes.all().filter((t) => docTypes.isPayable(t.code)).map((t) => t.code);
  const open = getDb().prepare(`SELECT * FROM documents WHERE owner = ? AND status IN ('filed', 'review') AND channel IN ('drive_inbox', 'upload') AND mail_id = '' AND finance_sent = 0 AND finance_tries < ? AND doc_type IN (${[...new Set(types)].map(() => '?').join(', ')}) ORDER BY id LIMIT 5`).all(user.email, MAX_TRIES, ...new Set(types));
  for (const d of open) { try { await send(user, d, (await load(user, { id: d.drive_id, name: d.file_name })).pdf); } catch (e) { failed(d, e); } }
}

module.exports = { send, catchUp };
