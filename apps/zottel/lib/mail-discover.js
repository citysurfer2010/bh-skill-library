'use strict';
/**
 * Which mails Zottel has to look at: the order label, the mails with attachment since the last successful search, the own
 * scans, what listed senders have in spam, and what the run before this one had handed over (in part).
 */
const { getDb } = require('./db');
const mailSearch = require('./mail-search');
const store = require('./mail-doc-store');
const senders = require('./mail-senders');

const DAY = 24 * 3600_000;
const WINDOW = { min: 7, max: 60 };
const ORDERED = 'in:anywhere label:dms-ablegen';
const OPEN = '-in:trash -in:drafts -label:dms-abgelegt -label:dms-zu-prüfen -label:dms-ablegen';
const queries = (days, list = []) => ({
  NEW: `has:attachment newer_than:${days}d -in:sent -in:spam ${OPEN}`,
  // Scans the person mails to their own address are in "Sent" too, so the search above leaves them out.
  OWN: `has:attachment newer_than:${days}d from:me to:me -in:spam ${OPEN}`,
  SPAM: list.length ? `has:attachment newer_than:${days}d in:spam {${list.map((a) => `from:${a}`).join(' ')}}` : null,
});

const fresh = (m, extra) => ({ id: m.id, subject: m.subject === '?' ? '' : m.subject, sender: m.from, state: 'todo', asked: false, parts: null, nextAt: new Date(0).toISOString(), ...extra });

/** A mail with the order label (or "Doch ablegen"): a new try with fresh counters, unless one is under way. */
function order(email, m, viaLabel = true) {
  const row = store.get(email, m.id);
  if (!row) { store.put(email, fresh(m, { asked: true, order: 'open' })); return; }
  if (viaLabel && row.spam) { delete row.spam; store.put(email, row); } // the person put the label there themselves
  if (row.order === 'open') return;
  getDb().prepare("DELETE FROM invoice_seen WHERE user_email = ? AND source = 'pay' AND outcome = 'error' AND ref LIKE 'gmail:' || ? || ':%'").run(email, m.id);
  store.put(email, { ...store.restart(row), asked: true, order: 'open', rebuild: true });
}

async function findOrders(email) {
  for (const m of (await mailSearch.all(email, ORDERED)).mails) order(email, m);
}

function take(email, m, own) {
  const row = store.get(email, m.id);
  if (!row) store.put(email, fresh(m, { hasAttachment: true, ...(own ? { own } : {}) }));
  else if (row.spam && !row.order) store.put(email, fresh(m, { hasAttachment: true, ...(own ? { own } : {}) })); // moved out of spam
  else if (own && !row.own) store.put(email, { ...row, own });
}

/** A listed sender in spam is only shown, never filed or labelled on its own. */
function takeSpam(email, m) {
  if (!senders.list(email).includes(senders.addressOf(m.from)) || store.get(email, m.id)) return;
  store.put(email, fresh(m, { state: 'review', spam: true, hasAttachment: true, parts: [], hint: 'Liegt im Spam-Ordner, deshalb nicht automatisch abgelegt', nextAt: null }));
}

/** Days back to the last search that went through, at least 7, at most 60. */
function days(email, at) {
  const last = getDb().prepare('SELECT docs_ok FROM invoice_watch WHERE user_email = ?').get(email)?.docs_ok;
  return Math.min(WINDOW.max, Math.max(WINDOW.min, last ? Math.ceil((at - Date.parse(last)) / DAY) + 1 : 0));
}

/** Every search on its own: one that fails does not stop the others. Throws the first problem at the end. */
async function discover(email, at) {
  const problems = [];
  const attempt = async (work) => { try { return await work(); } catch (e) { problems.push(e.message); return false; } };
  const each = async (query, use) => { const r = await mailSearch.all(email, query); r.mails.forEach((m) => use(m)); return r.complete; };
  await attempt(() => findOrders(email));
  const q = queries(days(email, at), senders.list(email));
  const incoming = await attempt(() => each(q.NEW, (m) => take(email, m, false)));
  const own = await attempt(() => each(q.OWN, (m) => take(email, m, true)));
  if (q.SPAM) await attempt(() => each(q.SPAM, (m) => takeSpam(email, m)));
  if (incoming && own) getDb().prepare('UPDATE invoice_watch SET docs_ok = ? WHERE user_email = ?').run(at.toISOString(), email);
  if (problems.length) throw new Error(problems[0]);
}

/**
 * Mails handed over (in part) before this run existed: an old "sent" says nothing about all attachments. They are read
 * again; what the DMS has is recognised by its content key and not sent again, everything else is tried as usual.
 */
function adopt(email) {
  const rows = getDb().prepare("SELECT ref, outcome FROM invoice_seen WHERE user_email = ? AND source IN ('dms', 'dms-wait')").all(email);
  for (const { ref, outcome } of rows) {
    if (outcome === 'none') continue; // that mail had nothing to hand over
    const id = ref.startsWith('gmail:') ? ref.split(':')[1] : ref;
    if (!store.get(email, id)) store.put(email, fresh({ id, subject: '', from: '' }, { adopted: true }));
  }
}

module.exports = { discover, findOrders, order, adopt, queries, ORDERED };
