'use strict';
/**
 * What a document that came with a Gmail mail carries from its very first write on (mail-intake.js, intake.js, intake-split.js):
 * channel mail, the message id, the attachment it belongs to (mail_part = source_ref of the attachment, also on parts and the whole of a package),
 * the mail data, and finance_sent = 1: for mail documents ONLY Zottel hands over to finance, the DMS never (finance-handover.js skips them).
 */
const { getDb } = require('./db');
const docTypes = require('./doc-types');
const documents = require('./documents');

/** mail = { id, part, url, subject, from } | null → the columns, {} for a document of another channel */
const base = (mail) => (mail ? { channel: 'mail', finance_sent: 1, mail_id: mail.id, mail_part: mail.part, mail_url: mail.url || '', mail_subject: mail.subject || '', mail_from: mail.from || '' } : {});

/** More than one document to pay out of the same mail: Zottel made one payment only, so a person should look (hint on each). */
function flagMultiple(d) {
  if (!d.mail_id || !docTypes.isPayable(d.doc_type)) return;
  const others = getDb().prepare('SELECT * FROM documents WHERE owner = ? AND mail_id = ? AND id <> ? AND (parent_id IS NULL OR parent_id <> ?) AND id <> ?').all(d.owner, d.mail_id, d.id, d.id, d.parent_id ?? 0)
    .filter((o) => docTypes.isPayable(o.doc_type));
  if (!others.length) return;
  const hint = 'Mail enthielt mehrere Belege; Zahlung nur für einen angelegt – bitte prüfen';
  for (const x of [d, ...others]) documents.addHint(x.id, hint);
}

module.exports = { base, flagMultiple };
