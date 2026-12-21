'use strict';
/**
 * One row per mail Zottel looked at for the DMS (table mail_docs): state todo | working | review | filed | skipped, the
 * attachments with what happened to each (data.parts), errors with a fixed code and a text, and when to look again.
 */
const { getDb } = require('./db');
const { mailUrl } = require('./mail-dms');
const senders = require('./mail-senders');
const { troubled } = require('./mail-labels');

const SHOWN = 5;
const MAX_SHOWN = 500;
const revive = (r) => r && ({ ...JSON.parse(r.data), id: r.id, subject: r.subject, sender: r.sender, state: r.state, asked: !!r.asked, nextAt: r.next_at });

const get = (email, id) => revive(getDb().prepare('SELECT * FROM mail_docs WHERE user_email = ? AND id = ?').get(email, id));
function put(email, row) {
  const { id, subject = '', sender = '', state, asked, nextAt = null, ...data } = row;
  getDb().prepare(`INSERT INTO mail_docs (user_email, id, subject, sender, state, asked, data, next_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (user_email, id) DO UPDATE SET subject = excluded.subject, sender = excluded.sender, state = excluded.state, asked = excluded.asked, data = excluded.data, next_at = excluded.next_at, updated_at = excluded.updated_at`)
    .run(email, id, subject, sender, state, asked ? 1 : 0, JSON.stringify(data), nextAt, new Date().toISOString(), new Date().toISOString());
  return row;
}
const due = (email, at) => getDb().prepare('SELECT * FROM mail_docs WHERE user_email = ? AND next_at <= ? ORDER BY created_at, rowid').all(email, at.toISOString()).map(revive);
const activeUsers = () => getDb().prepare('SELECT user_email FROM invoice_watch WHERE active = 1').all().map((r) => r.user_email);

/** The row once more from the start: counters, hints and labels of the last try are forgotten. */
function restart(row) {
  const next = { ...row, state: 'todo', nextAt: new Date(0).toISOString() };
  for (const k of ['label', 'hint', 'code', 'problem', 'tries', 'failedSince', 'checked', 'since', 'payWait', 'payNext', 'labelTries', 'gone']) delete next[k];
  return next;
}
/** Listed addresses that are new: what was left out of their mails is looked at again. */
function revisit(email, addresses) {
  const rows = getDb().prepare("SELECT * FROM mail_docs WHERE user_email = ? AND state = 'skipped'").all(email).map(revive);
  for (const row of rows) if (addresses.includes(senders.addressOf(row.sender))) put(email, { ...restart(row), parts: null });
}

/** "Doch ablegen" is offered where something was left out that an order would take. */
const canFile = (row) => !row.gone && row.order !== 'open' && (row.state === 'skipped' || (!!row.spam && !row.parts?.length) || (row.parts || []).some((p) => p.status === 'dropped' && !p.noise));

/** Why this mail is where it is, and what was left out, in German. */
function reasonOf(row) {
  const parts = row.parts || [];
  const open = parts.filter((p) => p.status === 'failed' || p.dms === 'review' || (p.status === 'todo' && p.reason) || p.note);
  const left = parts.filter((p) => p.status === 'dropped').map((p) => (p.name ? `${p.name} (${p.reason})` : p.reason));
  const why = [row.hint, row.problem, ...open.map((p) => `${p.name}: ${p.dms === 'review' ? p.problem || 'wartet im DMS auf Prüfung' : p.reason || p.note}`)].filter(Boolean);
  return [...why, ...(left.length ? [`Nicht übernommen: ${left.join(', ')}`] : [])].join(' · ').slice(0, 600);
}

/** For "Mein Zottel": how many of each and the last ones with subject, reason and link. */
function view(email, shown = SHOWN) {
  const limit = Math.min(MAX_SHOWN, Math.max(SHOWN, Number(shown) || SHOWN));
  const w = getDb().prepare('SELECT docs_run, docs_problem FROM invoice_watch WHERE user_email = ?').get(email);
  const rows = getDb().prepare('SELECT * FROM mail_docs WHERE user_email = ? ORDER BY updated_at DESC, rowid DESC').all(email).map(revive);
  const groupOf = (r) => (r.hint || r.state === 'review' || troubled(r) ? 'review' : r.state === 'todo' || r.state === 'working' ? 'open' : r.state);
  const groups = Object.fromEntries(['filed', 'review', 'skipped', 'open'].map((g) => [g, { count: 0, mails: [] }]));
  for (const r of rows) {
    const g = groups[groupOf(r)];
    g.count += 1;
    if (g.mails.length < limit) g.mails.push({ id: r.id, subject: r.subject || '(kein Betreff)', reason: reasonOf(r), url: mailUrl(email, r.id), file: canFile(r) });
  }
  return { lastRun: w?.docs_run || null, problem: w?.docs_problem || null, alwaysFrom: senders.list(email), shown: limit, ...groups };
}

module.exports = { get, put, due, activeUsers, restart, revisit, canFile, view };
