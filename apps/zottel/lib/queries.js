'use strict';
/**
 * Standard queries: questions a person asks again and again, one tap on the start page.
 * Saved only when the person agreed; Zottel offers it when a first question came up repeatedly.
 */
const { getDb } = require('./db');

const MAX = 12;
const REPEAT_DAYS = 60;
const now = () => new Date().toISOString();
const plain = (r) => (r ? { ...r } : null);

const list = (email) => getDb().prepare('SELECT id, title, prompt, uses, last_used, created_at FROM queries WHERE user_email = ? ORDER BY uses DESC, id').all(email).map(plain);

/** Same title replaces the old one. → { id } or { error } */
function save(email, { title, prompt } = {}) {
  const t = String(title || '').replace(/\s+/g, ' ').trim().slice(0, 40); const p = String(prompt || '').trim().slice(0, 500);
  if (!t || !p) return { error: 'title und prompt fehlen' };
  const db = getDb();
  const old = db.prepare('SELECT id FROM queries WHERE user_email = ? AND lower(title) = lower(?)').get(email, t);
  if (old) { db.prepare('UPDATE queries SET title = ?, prompt = ? WHERE id = ?').run(t, p, old.id); return { id: Number(old.id), replaced: true }; }
  if (list(email).length >= MAX) return { error: `Höchstens ${MAX} Standardabfragen, lösche zuerst eine` };
  return { id: Number(db.prepare('INSERT INTO queries (user_email, title, prompt, created_at) VALUES (?, ?, ?, ?)').run(email, t, p, now()).lastInsertRowid) };
}

const remove = (email, id) => getDb().prepare('DELETE FROM queries WHERE id = ? AND user_email = ?').run(Number(id), email).changes > 0;

/** One tap: counts the use and returns what to ask. */
function use(email, id) {
  const q = plain(getDb().prepare('SELECT id, title, prompt FROM queries WHERE id = ? AND user_email = ?').get(Number(id), email));
  if (q) getDb().prepare('UPDATE queries SET uses = uses + 1, last_used = ? WHERE id = ?').run(now(), q.id);
  return q;
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFC').replace(/[^\p{L}\p{N} ]+/gu, ' ').replace(/\s+/g, ' ').trim();

/** First questions of the last 60 days that came up at least twice and are not saved yet. */
function repeated(email, min = 2) {
  const since = new Date(Date.now() - REPEAT_DAYS * 86_400_000).toISOString();
  const firsts = getDb().prepare(`SELECT m.content FROM chats c JOIN messages m ON m.id = (SELECT min(id) FROM messages WHERE chat_id = c.id AND role = 'user' AND hidden = 0)
    WHERE c.user_email = ? AND c.kind = 'chat' AND c.created_at >= ?`).all(email, since).map((r) => r.content);
  const saved = new Set(list(email).map((q) => norm(q.prompt)));
  const counts = new Map();
  for (const text of firsts) { const k = norm(text); if (k && k.length <= 200 && !saved.has(k)) counts.set(k, { text, n: (counts.get(k)?.n || 0) + 1 }); }
  return [...counts.values()].filter((c) => c.n >= min).sort((a, b) => b.n - a.n).slice(0, 5);
}

function forPrompt(email) {
  const saved = list(email).map((q) => `- (${q.id}) ${q.title}: ${q.prompt}`).join('\n');
  const again = repeated(email).map((r) => `- ${r.n}x: ${r.text.replace(/\s+/g, ' ').slice(0, 160)}`).join('\n');
  return [saved && `Saved standard queries of this user (buttons on the start page):\n${saved}`, again && `Questions this user started a chat with repeatedly, not saved yet. If the current question is one of them, offer once at the end of your answer to save it as a standard query (one tap on the start page); save with query_save only after yes:\n${again}`].filter(Boolean).join('\n\n');
}

module.exports = { list, save, remove, use, repeated, forPrompt, norm, MAX };
