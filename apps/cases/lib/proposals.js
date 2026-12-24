'use strict';
/**
 * Suggestions out of new mails and documents: "new" = this matter needs a case, "link" = this document belongs to that case.
 * They belong to one person (own mailbox, own documents). Nothing is created or linked before that person says yes.
 */
const { getDb, tx, nowIso } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const types = require('./types');
const links = require('./links');
const events = require('./events');

const rows = (email, kind) => getDb().prepare("SELECT * FROM case_proposals WHERE email = ? AND kind = ? AND state = 'open' ORDER BY id").all(email, kind);
const mailsOf = (id) => getDb().prepare('SELECT message_id, sender, subject, at FROM case_mail_items WHERE proposal_id = ? ORDER BY at').all(id);
const docsOf = (id) => getDb().prepare('SELECT number, title, sender FROM case_doc_items WHERE proposal_id = ? ORDER BY number').all(id);
const name = (sender) => sender.replace(/\s*<.*>/, '').replace(/"/g, '');

function add(email, p) {
  return Number(getDb().prepare('INSERT INTO case_proposals (email, kind, case_id, type, title, description, next_step, due_on, reason, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(email, p.kind, p.case_id ?? null, p.type || '', p.title, p.description || '', p.next_step || '', p.due_on || null, p.reason || '', nowIso()).lastInsertRowid);
}

/** What the model is told about the open ones. */
const forModel = (email) => rows(email, 'new').map((p) => ({ id: p.id, title: p.title, description: p.description.slice(0, 400) }));

/** The open suggestions for new cases, with the mails and documents they come from. */
function list(email) {
  const { urlOf } = require('./mail');
  return rows(email, 'new').map((p) => {
    const type = types.get(p.type);
    return { id: p.id, title: p.title, type: p.type, type_label: type?.label || '', icon: type?.icon || '', description: p.description, next_step: p.next_step, due_on: p.due_on, reason: p.reason,
      sources: [...mailsOf(p.id).map((m) => ({ kind: 'mail', ref: m.message_id, label: `${name(m.sender)}: ${m.subject || 'Ohne Betreff'}`, url: urlOf(email, m.message_id) })),
        ...docsOf(p.id).map((d) => ({ kind: 'document', ref: d.number, label: [d.sender, d.title].filter(Boolean).join(': '), url: `/dms/d/${d.number}` }))] };
  });
}

/** Documents suggested for this case; one somebody has linked meanwhile is no question any more. */
const documentsFor = (c, email) => getDb().prepare(`SELECT p.id, p.reason, d.number, d.title, d.sender FROM case_proposals p JOIN case_doc_items d ON d.proposal_id = p.id
  WHERE p.case_id = ? AND p.email = ? AND p.kind = 'link' AND p.state = 'open' AND NOT EXISTS (SELECT 1 FROM case_links l WHERE l.case_id = p.case_id AND l.kind = 'document' AND l.ref = d.number) ORDER BY p.id`).all(c.id, email);

/** Its mails and documents now belong to the case; later mails of the same conversation follow them (lib/mail-intake.js). */
function attach(p, c, actor) {
  for (const d of docsOf(p.id)) links.add(c, { kind: 'document', ref: d.number, label: [d.sender, d.title].filter(Boolean).join(': ') }, actor);
  getDb().prepare("UPDATE case_doc_items SET state = 'linked', case_id = ? WHERE proposal_id = ?").run(c.id, p.id);
  getDb().prepare("UPDATE case_mail_items SET state = 'linked', case_id = ? WHERE proposal_id = ?").run(c.id, p.id);
}

function reopen(id, actor) {
  return tx(() => {
    const { changes } = getDb().prepare("UPDATE case_proposals SET state = 'open', decided_at = NULL WHERE id = ? AND email = ? AND state = 'rejected'").run(Number(id) || 0, actor.email);
    if (!changes) throw fail('Dieser Vorschlag lässt sich nicht wieder öffnen', 404);
    getDb().prepare("UPDATE case_doc_items SET state = 'proposed' WHERE proposal_id = ?").run(Number(id));
    return { reopened: true };
  });
}

/** { accept: true } creates the suggested case (or links the document), with `case` everything goes to that one instead; false forgets it, { reopen: true } takes that back. */
function decide(id, input, actor) {
  if (input.reopen === true) return reopen(id, actor);
  if (typeof input.accept !== 'boolean') throw fail('accept fehlt (true oder false)');
  return tx(() => {
    const p = getDb().prepare("SELECT * FROM case_proposals WHERE id = ? AND email = ? AND state = 'open'").get(Number(id) || 0, actor.email);
    if (!p) throw fail('Dieser Vorschlag ist nicht mehr offen', 404);
    const close = (state, caseId) => getDb().prepare('UPDATE case_proposals SET state = ?, case_id = ?, decided_at = ? WHERE id = ?').run(state, caseId, nowIso(), p.id);
    if (!input.accept) {
      close('rejected', p.case_id);
      getDb().prepare("UPDATE case_doc_items SET state = 'rejected' WHERE proposal_id = ?").run(p.id);
      return { accepted: false };
    }
    let c;
    if (input.case || p.kind === 'link') {
      c = load(input.case || p.case_id, actor);
      if (p.kind === 'new') events.add(c.id, actor, { kind: 'comment', text: [p.title, p.description, p.next_step && `Zu tun: ${p.next_step}`].filter(Boolean).join('\n') });
    } else {
      const made = require('./cases').create({ type: p.type, title: p.title, description: p.description, next_step: p.next_step, ...(p.due_on ? { due_on: p.due_on } : {}), assignee_kind: 'me', external_key: `proposal-${p.id}` }, actor);
      c = load(made.number, actor);
    }
    attach(p, c, actor);
    close('accepted', c.id);
    return { accepted: true, number: c.number };
  });
}

module.exports = { add, list, forModel, documentsFor, decide };
