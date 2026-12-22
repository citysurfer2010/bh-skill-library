'use strict';
/**
 * The right column (as in Buddy, Matti 08.12.2026): plan of this chat, what Zottel is working on elsewhere,
 * the next routines, and the results of this chat. Results come from confirmed cards and links in answers,
 * so they survive a reload.
 */
const store = require('./store');
const routines = require('./routines');
const { getDb } = require('./db');

const MAX_RESULTS = 200;
const URL = /https:\/\/[^\s)<>"']+/g;
const FILE_HOSTS = /^https:\/\/(docs|drive|mail|calendar|tasks)\.google\.com\//;

// Card tool → what came out of it. Other actions (heating, beamer …) are no results.
const KINDS = [
  [/_sheets_createTable$/, 'Tabelle', (a) => a.title],
  [/_docs_createLetter$/, 'Brief', (a) => a.title || a.subject],
  [/^zottel_photos_pdf$/, 'PDF', (a) => a.name],
  [/^zottel_post_letter$/, 'Brief per Post', (a) => a.address],
  [/^zottel_submit_form$/, 'Online-Formular', (a) => a.page],
  [/_(send|sendDraft)$/, 'E-Mail', (a) => a.subject || a.compose?.subject],
  [/_createDraft$/, 'Entwurf', (a) => a.subject],
  [/(calendar|familycal).*(create|new)|_new_create/, 'Termin', (a) => a.summary || a.title],
  [/_tasks_create$/, 'Aufgabe', (a) => a.title],
  [/_drive_upload_file$|_drive_copy/, 'Datei', (a) => a.fileName || a.name],
  [/_(docs|sheets|slides)_create$/, 'Dokument', (a) => a.title],
];

function linkOf(tool, result) {
  const urls = String(result || '').match(URL) || [];
  const file = urls.find((u) => FILE_HOSTS.test(u));
  if (file) return file;
  const thread = /_(send|sendDraft)$/.test(tool) && /Thread: ([\w-]+)/.exec(result || '')?.[1];
  if (thread) return `https://mail.google.com/mail/u/0/#all/${thread}`;
  const draft = /_createDraft$/.test(tool) && /ID: ([\w-]+)/.exec(result || '')?.[1];
  return draft ? 'https://mail.google.com/mail/u/0/#drafts' : null;
}

/** The Drive file behind a link, whatever follows it (/edit, ?usp=…). */
const fileOf = (url) => (/^https:\/\/(docs|drive)\.google\.com\//.test(url || '') && !/\/folders\//.test(url) ? /\/d\/([\w-]+)/.exec(url)?.[1] || /[?&]id=([\w-]+)/.exec(url)?.[1] || null : null);
const VAGUE = /^(hier|link|ansehen|(\S+ )?(öffnen|ansehen|anzeigen))$/i; // a label that does not name the file

/** Results of one chat, newest first; a file appears once, under the name that says most. */
function results(chatId) {
  const out = []; const seen = new Map();
  const add = (entry) => {
    const file = fileOf(entry.url); const key = file || entry.url;
    const known = key && seen.get(key);
    if (known) { if (VAGUE.test(known.title) && !VAGUE.test(entry.title)) known.title = entry.title; return; }
    const row = { ...entry, file }; if (key) seen.set(key, row);
    out.push(row);
  };
  for (const c of store.cardsOf(chatId).filter((x) => x.status === 'done').reverse()) {
    const kind = KINDS.find(([re]) => re.test(c.tool));
    if (kind) add({ kind: kind[1], title: String(kind[2](c.args || {}) || kind[1]).slice(0, 120), url: linkOf(c.tool, c.result), at: c.created_at });
  }
  // Links Zottel gave in his answers, e.g. [Tabelle öffnen](…) for a file made without a card.
  const said = getDb().prepare("SELECT content, created_at FROM messages WHERE chat_id = ? AND role = 'assistant' AND hidden = 0 AND content LIKE '%https://%' ORDER BY id DESC LIMIT 100").all(chatId);
  for (const m of said) {
    for (const [, label, url] of String(m.content).matchAll(/\[([^\]\n]{1,120})\]\((https:\/\/(?:docs|drive)\.google\.com\/[^\s)]+)\)/g)) {
      add({ kind: /spreadsheets/.test(url) ? 'Tabelle' : /document/.test(url) ? 'Dokument' : /\/folders\//.test(url) ? 'Ordner' : 'Datei', title: label, url, at: m.created_at });
    }
  }
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, MAX_RESULTS);
}

/** Chats where Zottel works right now or waits for the person. */
function activity(email, isRunning) {
  const since = new Date(Date.now() - 2 * 86_400_000).toISOString();
  return store.listChats(email).filter((c) => c.updated_at >= since).map((c) => {
    const waiting = store.pendingCount(c.id) > 0;
    const working = isRunning(c.id) || store.openCount(c.id) > store.pendingCount(c.id);
    if (!working && !waiting) return null;
    const steps = store.stepsOf(c.id); const done = steps.filter((s) => s.done).length;
    const current = steps.find((s) => !s.done)?.text || null;
    return { id: c.id, title: c.title, kind: c.kind, state: working ? 'working' : 'waiting', since: c.updated_at, progress: steps.length ? { done, total: steps.length, current } : null };
  }).filter(Boolean).slice(0, 8);
}

const nextRoutines = (email) => routines.list(email).filter((r) => r.active && r.next_run).sort((a, b) => a.next_run.localeCompare(b.next_run)).slice(0, 3).map((r) => ({ id: r.id, title: r.title, next: r.next_run, chatId: r.chat_id || null }));

function side(email, chat, isRunning) {
  return {
    plan: chat ? { busy: isRunning(chat.id), steps: store.stepsOf(chat.id) } : null,
    activity: activity(email, isRunning),
    routines: nextRoutines(email),
    results: chat ? results(chat.id) : [],
  };
}

module.exports = { side, results, activity, linkOf };
