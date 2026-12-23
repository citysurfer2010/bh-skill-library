'use strict';
/** What is stored about the letter of a statement: its versions, attachments, proposals and the released file, checked against its hash. */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { all } = require('./db');
const { resolve } = require('./values');
const { currentRelease, linesOf } = require('./utility-data');
const { DATA_DIR } = require('./config');
const markup = require('./mail-markup');
const { fail } = require('./errors');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const fileOf = (sha) => path.join(DATA_DIR, 'letters', `${sha}.pdf`);

const lettersOf = (id) => all('SELECT * FROM utility_letter WHERE statement = ? ORDER BY revision DESC', id);
const attachmentsOf = (id) => all('SELECT document_ref, pages, label FROM letter_attachment WHERE statement = ? ORDER BY position', id);
/** From this amount BH Versand proposes registered mail on its own (its default threshold). */
const REGISTERED_ABOVE = 25_000;

/**
 * How a letter would go out: the ways as lib/letter-handover sets them and BH Versand preselects them, and the e-mail as it
 * is sent. content: what lib/letter-data.compose made (stored with a released letter).
 */
function sendInfo(content) {
  const { mail, delivery } = content;
  const recipients = mail.recipients.map((r) => ({ contact: r.contact || null, name: r.name, email: r.email, address: [r.street, `${r.zip} ${r.city}`.trim()].filter(Boolean).join(', ') }));
  const unreached = recipients.filter((r) => !r.email).map((r) => r.name);
  const post = delivery === 'post' || (delivery !== 'email' && (content.amount_cents > REGISTERED_ABOVE || unreached.length > 0));
  return { email: recipients.length > unreached.length, post, registered: post, recipients, without_email: unreached, subject: mail.subject,
    text: markup.toText(mail.body), html: mail.format === 'markup' ? markup.toHtml(mail.body) : null };
}

const shown = (l) => l && { number: l.number, revision: l.revision, sha256: l.sha256, size: l.size, pages: l.pages, released_by: l.released_by, released_at: l.released_at, shipment: l.shipment,
  amount_cents: JSON.parse(l.content).amount_cents, attachments: JSON.parse(l.content).attachments, send: sendInfo(JSON.parse(l.content)) };

function statementOf(ref) {
  const row = resolve('utility_statement', ref);
  if (row.archived_at || row.cancel_reason) throw fail('Diese Abrechnung ist storniert oder verworfen: dazu gibt es keinen Brief', 409);
  return row;
}

/** Only the latest released version of its period leaves the house (lib/utility-data.currentRelease). */
const current = (ref) => currentRelease(statementOf(ref));

/** The papers the statement was computed from, as proposals for attachments; not the owners' statement: it also shows what a tenant does not pay, its allocatable items stand in the letter. */
function suggestions(row) {
  const year = row.period_to.slice(0, 4);
  const out = new Map();
  const add = (ref, label) => { if (ref && !out.has(ref)) out.set(ref, { document_ref: ref, label }); };
  const units = all('SELECT unit FROM agreement_unit WHERE agreement = ? AND archived_at IS NULL', row.agreement).map((u) => u.unit);
  const marks = units.map(() => '?').join(', ') || 'NULL';
  if (!row.repairs_only) {
    for (const s of all(`SELECT document_ref, source FROM cost_statement WHERE unit IN (${marks}) AND archived_at IS NULL AND period_from = ? AND period_to = ? AND source <> 'weg' ORDER BY source DESC`, ...units, row.period_from, row.period_to)) {
      add(s.document_ref, `${{ meter: 'Heizkostenabrechnung', own: 'Kostenbelege' }[s.source]} ${year}`);
    }
    for (const i of all(`SELECT i.document_ref, t.label, t.heating FROM cost_item i JOIN cost_statement s ON s.id = i.cost_statement JOIN cost_types t ON t.key = i.cost_type
      WHERE i.archived_at IS NULL AND s.archived_at IS NULL AND i.allocatable = 1 AND s.unit IN (${marks}) AND s.period_from = ? AND s.period_to = ? ORDER BY i.id`, ...units, row.period_from, row.period_to)) {
      add(i.document_ref, i.heating ? `Heizkostenabrechnung ${year}` : `Beleg ${i.label} ${year}`);
    }
    for (const n of all(`SELECT document_ref FROM tax_notice WHERE unit IN (${marks}) AND archived_at IS NULL AND (valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?)`, ...units, row.period_to, row.period_from)) {
      add(n.document_ref, 'Grundsteuerbescheid');
    }
  }
  for (const l of linesOf(row.id).filter((x) => x.kind === 'repair')) add(l.document_ref, `Rechnung zur ${l.label.split(':')[0]}`);
  return [...out.values()];
}

function status(ref) {
  const row = statementOf(ref);
  const letters = lettersOf(row.id);
  const repairs = linesOf(row.id).filter((l) => l.kind === 'repair').reduce((s, l) => s + l.amount_cents, 0);
  return { statement: row.number, released: row.status === 'released', version: row.version, year: Number(row.period_to.slice(0, 4)), total_cents: (row.result_cents || 0) + repairs, shipment: row.dispatch_ref, letter: shown(letters[0]) || null,
    versions: letters.map(shown), attachments: attachmentsOf(row.id), suggestions: suggestions(row) };
}

/** The stored file of the latest (or the named) letter, checked against its hash. */
function file(ref, number = null) {
  const row = resolve('utility_statement', ref);
  const l = lettersOf(row.id).find((x) => !number || x.number === number);
  if (!l) throw fail('Zu dieser Abrechnung ist noch kein Brief freigegeben', 404);
  let bytes;
  try { bytes = fs.readFileSync(fileOf(l.sha256)); } catch { throw fail('Die Datei des Briefs fehlt', 409); }
  if (sha256(bytes) !== l.sha256) throw fail('Die Datei des Briefs wurde verändert und wird nicht verwendet', 409);
  const content = JSON.parse(l.content);
  const name = `Nebenkostenabrechnung ${row.period_to.slice(0, 4)} ${content.mail.recipients.map((r) => r.name).join(', ')} ${row.number}.pdf`;
  return { bytes, name, letter: l, content };
}

module.exports = { REGISTERED_ABOVE, sendInfo, sha256, fileOf, lettersOf, attachmentsOf, statementOf, current, suggestions, status, file };
