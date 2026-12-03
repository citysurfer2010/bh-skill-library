'use strict';
/**
 * Daily look at all runs: did everyone get an answer? Two silent runs stayed unnoticed for three days (03.12.2026).
 * Only numbers are reported, never the content of a conversation. Silence means everything was fine.
 */
const { getDb } = require('./db');
const store = require('./store');

const DAY_MS = 24 * 3600_000;
const HOUR = 7;
const SILENT_AFTER_MS = 15 * 60_000;

const record = (r) => getDb().prepare('INSERT INTO runs (chat_id, ended_at, ms, rounds, outcome, tools, failed) VALUES (?, ?, ?, ?, ?, ?, ?)').run(r.chatId, new Date().toISOString(), r.ms, r.rounds, r.outcome, r.tools, r.failed);
const seenAdmin = (email) => getDb().prepare('INSERT OR IGNORE INTO watchers (user_email) VALUES (?)').run(email);

function stats(at = Date.now()) {
  const since = new Date(at - DAY_MS).toISOString();
  const runs = getDb().prepare('SELECT * FROM runs WHERE ended_at >= ?').all(since);
  const count = (o) => runs.filter((r) => r.outcome === o).length;
  const silent = getDb().prepare(`SELECT count(*) AS n FROM chats c WHERE c.updated_at >= ? AND c.updated_at < ?
    AND (SELECT role FROM messages m WHERE m.chat_id = c.id ORDER BY id DESC LIMIT 1) IN ('user', 'tool')
    AND NOT EXISTS (SELECT 1 FROM cards k WHERE k.chat_id = c.id AND k.status IN ('pending', 'running'))`).get(since, new Date(at - SILENT_AFTER_MS).toISOString()).n;
  const tools = runs.reduce((s, r) => s + r.tools, 0); const failed = runs.reduce((s, r) => s + r.failed, 0);
  return { runs: runs.length, silent, limit: count('limit'), rescue: count('rescue'), error: count('error'), tools, failed, slow: runs.filter((r) => r.ms > 120_000).length };
}

function problems(s) {
  return [
    s.silent && `${s.silent} ohne Antwort`,
    s.error && `${s.error} mit Fehler abgebrochen`,
    s.rescue && `${s.rescue} nur mit Notantwort`,
    s.limit && `${s.limit} an der Grenze der Schritte`,
    s.slow >= 3 && `${s.slow} länger als zwei Minuten`,
    s.tools >= 10 && s.failed / s.tools > 0.25 && `${s.failed} von ${s.tools} Abfragen fehlgeschlagen`,
  ].filter(Boolean);
}

const berlin = (at, options) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', ...options }).format(at);

/** Runs every minute, acts once a day from 7 o'clock. */
function tick(at = new Date()) {
  const day = berlin(at, { dateStyle: 'short' });
  if (Number(berlin(at, { hour: '2-digit', hour12: false })) < HOUR) return null;
  const db = getDb();
  if (db.prepare("SELECT value FROM settings WHERE key = 'watch_day'").get()?.value === day) return null;
  db.prepare("INSERT INTO settings (key, value) VALUES ('watch_day', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(day);
  db.prepare('DELETE FROM runs WHERE ended_at < ?').run(new Date(at.getTime() - 60 * DAY_MS).toISOString());
  const s = stats(at.getTime()); const found = problems(s);
  if (!found.length) return null;
  const text = `Qualitätswache: In den letzten 24 Stunden gab es ${s.runs} Läufe von Zottel, auffällig waren:\n\n${found.map((x) => `- ${x}`).join('\n')}\n\nInhalte von Gesprächen werden dabei nicht ausgewertet.`;
  for (const { user_email: email } of db.prepare('SELECT user_email FROM watchers').all()) {
    const chat = store.createRoutineChat(email, 'Qualitätswache');
    store.addMessage(chat.id, { role: 'assistant', content: text });
    store.setUnread(chat.id, true);
  }
  return found;
}

module.exports = { record, seenAdmin, stats, problems, tick };
