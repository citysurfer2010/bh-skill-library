'use strict';
/**
 * What a document that came with a Gmail mail carries from its very first write on (mail-intake.js, intake.js, intake-split.js):
 * channel mail, the message id, the attachment it belongs to (mail_part = source_ref of the attachment, also on parts and the whole of a package),
 * the mail data, and finance_sent = 1: for mail documents ONLY Zottel hands over to finance, the DMS never (finance-handover.js skips them).
 */
const crypto = require('crypto');
const { getDb } = require('./db');
const docTypes = require('./doc-types');
const documents = require('./documents');

/** The key of a whole mail (the PDF of the mail itself): its export differs each time, so the key names the message, not the content */
const wholeKey = (id) => crypto.createHash('sha256').update(`mail:${id}`).digest('hex').slice(0, 16);
/** mail.part = gmail:<message>:<key> */
const isWhole = (mail) => !!mail && mail.part === `gmail:${mail.id}:${wholeKey(mail.id)}`;

const address = (s) => (/<([^<>]*)>/.exec(s)?.[1] || String(s || '')).trim().toLowerCase();
/** The Gmail account of the mail link (authuser) */
const accountOf = (mail) => { try { return new URL(mail?.url).searchParams.get('authuser') || ''; } catch { return ''; } };
/** An own scan: flagged by Zottel (mail.own_scan, a scanner or company address) or mailed by the person to themself */
const isOwn = (email, mail) => !!mail && (!!mail.ownScan || [email, accountOf(mail)].map(address).filter(Boolean).includes(address(mail.from)));
/** What is never the sender of a document: the person's addresses; of a flagged own scan also the scanner's address and display name */
function ownSender(email, mail) {
  const name = mail?.ownScan ? String(mail.from || '').replace(/<[^<>]*>/, '').replace(/"/g, '').trim().toLowerCase() : '';
  return { addresses: [email, accountOf(mail), mail?.ownScan ? mail.from : ''].map(address).filter((a) => a.includes('@')), names: name ? [name] : [] };
}

/** A whole mail is correspondence, its title is the subject (the category comes from the content) */
function wholeFields(mail, fields) {
  const title = String(mail.subject || '').replace(/^\s*((aw|wg|re|fwd?)\s*:\s*)+/i, '').trim();
  return { doc_type: fields.main_cat ? 'correspondence' : '', uncertain: fields.uncertain.filter((k) => k !== 'doc_type' || !fields.main_cat), ...(title ? { title, title_manual: 1 } : {}) };
}

/** mail = { id, part, url, subject, from, paymentId, ownScan } | null → the columns, {} for a document of another channel */
const base = (mail) => (mail ? { channel: 'mail', finance_sent: 1, mail_id: mail.id, mail_part: mail.part, mail_url: mail.url || '', mail_subject: mail.subject || '', mail_from: mail.from || '', mail_payment: mail.paymentId || '', mail_own_scan: mail.ownScan ? 1 : 0 } : {});

/** More than one document to pay out of the same mail: Zottel made one payment only, so a person should look (hint on each). */
function flagMultiple(d) {
  if (!d.mail_id || !docTypes.isPayable(d.doc_type)) return;
  const others = getDb().prepare('SELECT * FROM documents WHERE owner = ? AND mail_id = ? AND id <> ? AND (parent_id IS NULL OR parent_id <> ?) AND id <> ?').all(d.owner, d.mail_id, d.id, d.id, d.parent_id ?? 0)
    .filter((o) => docTypes.isPayable(o.doc_type));
  if (!others.length) return;
  const hint = 'Mail enthielt mehrere Belege; Zahlung nur für einen angelegt – bitte prüfen';
  for (const x of [d, ...others]) documents.addHint(x.id, hint);
}

module.exports = { base, flagMultiple, wholeKey, isWhole, ownSender, isOwn, wholeFields };
