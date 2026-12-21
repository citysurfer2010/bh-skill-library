'use strict';
/**
 * "Dokumente aus E-Mails" (21.12.2026): every mail with an attachment is looked at once, and every mail with the label
 * "DMS/Ablegen", whatever its age. Runs after the invoice run (same switch); every two minutes it searches for new orders
 * only and looks at mails still open. Mails are only read; the three DMS labels are all that changes.
 */
const { getDb } = require('./db');
const store = require('./mail-doc-store');
const labels = require('./mail-labels');
const found = require('./mail-discover');
const sender = require('./mail-send');
const { check, expire, END_AFTER } = require('./mail-check');
const { seen, mark, inHours } = require('./seen');

const BUDGET = { files: 20, ms: 180_000 }; // per pass and user; the rest follows two minutes later
const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const ORDER_EVERY = 2 * MIN - 5000; // the timer is not exact

function stateOf(row) {
  const parts = row.parts || [];
  if (!row.parts || row.rebuild || parts.some((p) => p.status === 'todo')) return 'todo';
  const sent = parts.filter((p) => p.status === 'sent'); const failed = parts.some((p) => p.status === 'failed');
  if (!sent.length) return failed ? 'review' : 'skipped';
  if (!row.checked || sent.some((p) => p.dms === 'working')) return 'working';
  return failed || sent.some((p) => p.dms === 'review') ? 'review' : 'filed';
}

/** The mail was deleted in Gmail: said once, then nothing is called for it any more. */
function end(row) {
  delete row.code; delete row.problem; delete row.payWait; delete row.order;
  Object.assign(row, { state: 'review', hint: 'Mail nicht mehr vorhanden', nextAt: null });
}

/** When to look again: null = never (done). */
function nextAt(row, at, labelled) {
  const age = at - Date.parse(row.since || at.toISOString());
  const inMs = (ms) => new Date(+at + ms).toISOString();
  if (!labelled) return age > END_AFTER ? null : inMs([2 * MIN, 30 * MIN][row.labelTries - 1] || DAY);
  if (row.state === 'todo') {
    if (row.code === 'dms_no_inbox') return inMs(DAY);
    if (row.code === 'gmail_read') return inMs(row.tries >= 3 ? DAY : 30 * MIN);
    // Each file has its own time for the next try; one that only waits for its turn follows right away.
    const times = (row.parts || []).filter((p) => p.status === 'todo').map((p) => p.after || inMs(2 * MIN)).sort();
    return times[0] || inMs(2 * MIN);
  }
  if (age > END_AFTER) return null;
  if (row.state === 'working') return inMs(age < HOUR ? 2 * MIN : 30 * MIN);
  if (row.payWait) return inMs(30 * MIN);
  return row.state === 'review' && row.parts.some((p) => p.status === 'sent') ? inMs(age < DAY ? 30 * MIN : DAY) : null;
}

async function step(email, role, row, budget, at) {
  if (Date.now() > budget.until || (row.state === 'todo' && budget.files <= 0)) return; // stays due for the next pass
  if (row.state === 'todo') await sender.process(email, role, row, budget);
  else if (row.parts?.some((p) => p.status === 'sent') && (row.state !== 'filed' || row.payWait)) await check(email, role, row, at);
  row.since ||= at.toISOString();
  expire(row, at);
  row.state = stateOf(row);
  const labelled = row.gone || await labels.apply(email, row);
  if (row.gone) end(row);
  else row.nextAt = nextAt(row, at, labelled);
  store.put(email, row);
}

const lastOrders = new Map();
async function pass(email, search, at) {
  const w = getDb().prepare('SELECT * FROM invoice_watch WHERE user_email = ?').get(email);
  const role = w?.role || 'user';
  const problem = (text) => getDb().prepare('UPDATE invoice_watch SET docs_problem = ? WHERE user_email = ?').run(text, email);
  if (search) getDb().prepare('UPDATE invoice_watch SET docs_run = ?, docs_problem = NULL WHERE user_email = ?').run(at.toISOString(), email);
  try {
    if (!seen(email, 'labels', 'dms')) { await labels.ensure(email); mark(email, 'labels', 'dms', 'made'); }
  } catch (e) { problem(`Die Labels ließen sich nicht anlegen (labels): ${e.message}`.slice(0, 200)); }
  try {
    found.adopt(email);
    const ordersDue = Math.abs(at - (lastOrders.get(email) || 0)) >= ORDER_EVERY;
    if (search || ordersDue) lastOrders.set(email, +at);
    if (search) await found.discover(email, at);
    else if (ordersDue) await found.findOrders(email);
  } catch (e) { problem(`Gmail-Suche fehlgeschlagen (gmail_search): ${e.message}`.slice(0, 200)); }
  const budget = { files: BUDGET.files, until: Date.now() + BUDGET.ms, at };
  for (const row of store.due(email, at)) {
    try { await step(email, role, row, budget, at); } catch (e) {
      console.error(`[zottel] mail ${row.id}: ${e.message}`);
      store.put(email, { ...row, code: 'internal', problem: `Interner Fehler (internal): ${e.message}`.slice(0, 200), nextAt: new Date(+at + 30 * MIN).toISOString() });
    }
  }
}

const busy = new Map();
/** One run at a time per user. search = false: only what is still open. A search asked for during such a run follows it. */
function run(email, { search = true, at = new Date() } = {}) {
  const current = busy.get(email);
  if (current && (current.search || !search)) return current.done;
  const next = { search };
  next.done = (current?.done || Promise.resolve()).then(() => pass(email, search, at))
    .catch((e) => console.error(`[zottel] mail documents: ${e.message}`))
    .finally(() => { if (busy.get(email) === next) busy.delete(email); });
  busy.set(email, next);
  return next.done;
}
const running = (email) => busy.has(email);

/** Called every minute: orders and open mails of whoever switched it on, each on their own so nobody waits for another. */
function tick(at = new Date()) {
  return inHours(at) ? Promise.all(store.activeUsers().map((email) => run(email, { search: false, at }))) : Promise.resolve([]);
}

module.exports = { run, running, tick, order: found.order, queries: found.queries, ORDERED: found.ORDERED };
