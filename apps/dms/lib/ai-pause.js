'use strict';
/**
 * The AI is not available (credit used up, rate limit, gateway overloaded): while paused no file is read, no try is counted and nothing is
 * given up. The state lives in `meta`; llm.js sets it on the first such answer and clears it on a successful call. The provider has no
 * balance endpoint, so the check is a tiny call: every 10 minutes while paused (also at night; without a word about credit it may be a short rate limit: after 1, 2, 5, then 10), else once an hour without a successful call.
 * When it works again the waiting files are taken up at once, and documents that hang with the old 429 problem are read again (retry.js).
 */
const { getDb, nowIso } = require('./db');

const KEY = 'ai_pause';
const PAUSED_CHECK_MS = 10 * 60_000;
const SHORT_CHECKS_MS = [60_000, 2 * 60_000, 5 * 60_000];
const MAX_HITS = 4; // the same file ran into a pause this often although the AI worked in between: it fails, the next one goes on
const IDLE_CHECK_MS = 3600_000;
const OLD_PROBLEM = '%LLM-Gateway antwortet 429%';
const NO_CREDIT = 'KI-Guthaben ist leer. Neue Dokumente warten und werden nach dem Aufladen automatisch gelesen.';
const UNAVAILABLE = 'KI gerade nicht verfügbar. Neue Dokumente warten und werden automatisch gelesen, sobald sie wieder erreichbar ist.';

let lastOk = 0; let lastCheck = 0; let misses = 0; let resumed = Promise.resolve();
const waiters = [];

const state = () => { const r = getDb().prepare('SELECT value FROM meta WHERE key = ?').get(KEY); return r ? JSON.parse(r.value) : null; };
const paused = () => !!state();
/** null, or what the page says */
const notice = () => { const s = state(); return s ? { since: s.since, message: s.credit ? NO_CREDIT : UNAVAILABLE } : null; };

/** credit = the answer says that the credit is used up (stays until the pause ends) */
function mark(credit) {
  const s = state();
  if (!s) { lastCheck = Date.now(); misses = 0; }
  getDb().prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(KEY, JSON.stringify({ since: s?.since || nowIso(), credit: !!(credit || s?.credit) }));
}

function ok() {
  lastOk = Date.now();
  if (!getDb().prepare('DELETE FROM meta WHERE key = ?').run(KEY).changes) return;
  waiters.splice(0).forEach((go) => go());
  resumed = new Promise((done) => { setImmediate(() => resume().catch((e) => console.error('[dms] KI wieder da:', e.message)).finally(done)); });
}

/** Documents that hang with the old problem are read again; one that cannot start now is taken at the next check */
function revive() {
  const documents = require('./documents'); const retry = require('./retry'); const { watchOf } = require('./intake');
  const rows = getDb().prepare("SELECT id, owner FROM documents WHERE status IN ('review', 'error') AND channel <> 'import' AND problem LIKE ?").all(OLD_PROBLEM);
  for (const { id, owner } of rows) {
    try { retry.start({ email: owner, role: watchOf(owner)?.role || 'admin' }, documents.get(id)); } catch (e) { console.warn(`[dms] Erneut lesen (${id}):`, e.message); }
  }
}

/** Folder runs (also at night) for those who switched it on or have a file waiting, then the old cases and the handed-over files */
async function resume() {
  const intake = require('./intake');
  const rows = getDb().prepare(`SELECT user_email FROM watch w WHERE inbox_id IS NOT NULL AND (active = 1 OR EXISTS (SELECT 1 FROM documents d
    WHERE d.owner = w.user_email AND d.status = 'error' AND d.channel = 'drive_inbox' AND d.problem LIKE '%och nicht gelesen'))`).all();
  for (const { user_email: email } of rows) await intake.run(email).catch(() => null); // a run that is going on takes the files itself or the next one does
  revive();
  require('./drop-queue').resume();
}

async function probe() {
  lastCheck = Date.now();
  try { await require('./llm').chat({ model: 'tier:balanced', max_tokens: 1, messages: [{ role: 'user', content: 'ok' }] }); } catch { return false; }
  return true;
}

/** Called every minute (server.js) */
async function tick(at = Date.now(), check = probe) {
  const s = state(); const stopped = !!s;
  const due = stopped ? at - lastCheck >= ((!s.credit && SHORT_CHECKS_MS[misses]) || PAUSED_CHECK_MS) : at - lastOk >= IDLE_CHECK_MS && at - lastCheck >= IDLE_CHECK_MS;
  if (!due) return;
  if (!await check()) misses += 1; else if (!stopped) revive(); // after a pause ok() does it
}

/** Resolves when the AI is available */
const wait = () => (paused() ? new Promise((go) => { waiters.push(go); }) : Promise.resolve());
/** Runs fn once the AI is available and again after a pause it ran into (a takeover waits at the same file) */
async function patiently(fn) {
  for (let hits = 1; ; hits += 1) {
    await wait();
    try { return await fn(); } catch (e) { if (!e.aiUnavailable || hits >= MAX_HITS) throw e; }
  }
}

/** resolves when the work started by the end of a pause is done (tests) */
const settled = () => resumed;

module.exports = { paused, notice, mark, ok, tick, probe, patiently, settled };
