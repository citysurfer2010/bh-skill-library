'use strict';
/** What became of a mail (GET /api/external/documents/mail/<messageId>, 21.12.2026): Zottel sets the Gmail label by it. Own documents only. */
const { getDb } = require('./db');
const documents = require('./documents');
const docTypes = require('./doc-types');
const intake = require('./intake');

const MAX_TRIES = 3;

/** filed | review | working: a failed reading is „working“ while it is tried again, „review“ once given up */
function statusOf(d) {
  if (intake.busy.has(`${d.owner}:${d.mail_part}`)) return 'working';
  if (d.status === 'filed' || d.status === 'review') return d.status;
  return d.status === 'error' && d.tries >= MAX_TRIES ? 'review' : 'working';
}
function summary(d) {
  const status = statusOf(d);
  return { number: d.number, status, ...(d.problem && status !== 'working' ? { problem: d.problem } : {}) };
}

/** → { documents: [...] }, parts of a split attachment one by one; an unknown mail gives an empty list */
function ofMail(email, messageId) {
  const rows = getDb().prepare("SELECT id FROM documents WHERE owner = ? AND mail_id = ? AND mail_id <> '' ORDER BY id").all(email, String(messageId));
  return { documents: rows.map(({ id }) => documents.get(id)).map((d) => ({ ...summary(d), part: d.mail_part, title: d.title, doc_type: d.doc_type, payable: docTypes.isPayable(d.doc_type), url: `/dms/d/${d.number}`, problem: summary(d).problem || '' })) };
}

module.exports = { ofMail, summary, statusOf };
