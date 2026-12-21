'use strict';
/** What Zottel already handled (table invoice_seen), and the hours in which he works on his own. */
const { getDb } = require('./db');

const MAX_TRIES = 3;
const HOURS = [7, 22];

const seen = (email, source, ref) => getDb().prepare('SELECT * FROM invoice_seen WHERE user_email = ? AND source = ? AND ref = ?').get(email, source, ref);
function mark(email, source, ref, outcome, paymentId = null) {
  const before = seen(email, source, ref);
  getDb().prepare(`INSERT INTO invoice_seen (user_email, source, ref, outcome, payment_id, tries, at) VALUES (?, ?, ?, ?, ?, 1, ?)
    ON CONFLICT (user_email, source, ref) DO UPDATE SET outcome = excluded.outcome, payment_id = excluded.payment_id, tries = tries + 1, at = excluded.at`).run(email, source, ref, outcome, paymentId, new Date().toISOString());
  return before;
}
/** Handled for good, or tried too often. */
const done = (row) => !!row && (row.outcome !== 'error' || row.tries >= MAX_TRIES);

/**
 * A handover to finance, marked before the call. A marker that is still there belongs to a run that broke off: whether
 * finance has it is unknown, so it is never sent again blindly. ref = mail id or gmail:<id>:<hash>.
 */
async function handOver(email, ref, call, note) {
  mark(email, 'sending', ref, 'sending');
  const clear = () => getDb().prepare("DELETE FROM invoice_seen WHERE user_email = ? AND source = 'sending' AND ref = ?").run(email, ref);
  let out;
  try { out = await call(); } catch (e) { clear(); throw e; }
  note(out);
  clear();
  return out;
}
const interrupted = (email, mailId) => !!getDb().prepare("SELECT 1 FROM invoice_seen WHERE user_email = ? AND source = 'sending' AND (ref = ? OR ref LIKE 'gmail:' || ? || ':%')").get(email, mailId, mailId);
/** Mails whose handover broke off (a marker younger than 5 minutes may still be running). */
function unclear(email) {
  const rows = getDb().prepare("SELECT ref FROM invoice_seen WHERE user_email = ? AND ((source = 'sending' AND at < ?) OR (source = 'mail' AND (outcome = 'unclear' OR (outcome = 'error' AND tries >= ? AND ref IN (SELECT ref FROM invoice_seen WHERE user_email = ? AND source = 'noanswer'))))) ORDER BY at DESC").all(email, new Date(Date.now() - 5 * 60_000).toISOString(), MAX_TRIES, email);
  return [...new Set(rows.map((r) => (r.ref.startsWith('gmail:') ? r.ref.split(':')[1] : r.ref)))].slice(0, 5);
}

// formatToParts: a German hour alone reads "06 Uhr", which is no number.
const berlinHour = (at) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Berlin', hour: '2-digit', hourCycle: 'h23' }).formatToParts(at).find((x) => x.type === 'hour').value);
const inHours = (at) => berlinHour(at) >= HOURS[0] && berlinHour(at) < HOURS[1];

module.exports = { seen, mark, done, inHours, handOver, interrupted, unclear, MAX_TRIES };
