'use strict';
/**
 * Mails of a case, read in the person's own mailbox: those with its number in the subject and those lib/mail-intake.js put
 * there or suggests. Finding a mail never changes a status or a payment.
 */
const { getDb, nowIso } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const gateway = require('./gateway');

const CACHE_MS = 2 * 60_000;
const cache = new Map();

/** "ID: … | Von: … | Betreff: … | <date> | Thread: …" lines of google_gmail_search. */
const parse = (text) => String(text || '').split('\n').map((l, i, all) => [/^ID:\s*([\w-]+)\s*\|\s*Von:\s*(.*?)\s*\|\s*Betreff:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*Thread:\s*(\S*)/.exec(l), all[i + 1]]).filter(([hit]) => hit)
  .map(([[, id, from, subject, date, thread], next]) => ({ id, from, subject, thread, snippet: /^\s+\S/.test(next || '') ? next.trim() : '', date: Number.isNaN(Date.parse(date)) ? '' : new Date(date).toISOString() }));

/** The number in brackets or on its own, never as part of a longer one. */
const names = (subject, number) => new RegExp(`(^|[^A-Za-z0-9])${number}(?![A-Za-z0-9])`).test(subject);

async function search(email, q, maxResults = 25) {
  return parse(await gateway.callTool(email, 'google_gmail_search', { query: q, maxResults }));
}

const known = (caseId, email) => getDb().prepare('SELECT seen, fresh FROM case_mail WHERE case_id = ? AND email = ?').get(caseId, email);
function remember(caseId, email, seen, fresh) {
  getDb().prepare('INSERT INTO case_mail (case_id, email, seen, fresh, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(case_id, email) DO UPDATE SET seen = excluded.seen, fresh = excluded.fresh, updated_at = excluded.updated_at')
    .run(caseId, email, JSON.stringify(seen.slice(-200)), fresh ? 1 : 0, nowIso());
}
const hasNew = (caseId, email) => !!known(caseId, email)?.fresh;

const markNew = (caseId, email) => remember(caseId, email, JSON.parse(known(caseId, email)?.seen || '[]'), true);
const urlOf = (email, id) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(email)}#all/${id}`;
/** What the intake put here or suggests, with its short note. */
const intake = (c, email) => getDb().prepare("SELECT message_id AS id, sender AS \"from\", subject, at AS date, summary, todo, due_on, state FROM case_mail_items WHERE case_id = ? AND email = ? AND state IN ('linked', 'suggested')").all(c.id, email)
  .map((m) => ({ ...m, sure: m.state === 'linked', url: urlOf(email, m.id) }));

/** → { items, intake } ; opened in the browser, what is listed counts as seen. */
async function list(ref, actor) {
  const c = load(ref, actor);
  const key = `${actor.email} ${c.number}`;
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > CACHE_MS || (actor.via === 'web' && hasNew(c.id, actor.email))) {
    let mails;
    try { mails = await search(actor.email, `subject:${c.number}`); } catch (e) { throw fail(`E-Mails sind gerade nicht abrufbar: ${e.message}`.slice(0, 300), 502); }
    hit = { at: Date.now(), items: mails.filter((m) => names(m.subject, c.number)).map((m) => ({ ...m, sure: m.subject.includes(`[${c.number}]`), url: urlOf(actor.email, m.id) })) };
    if (cache.size > 500) cache.clear();
    cache.set(key, hit);
  }
  if (actor.via === 'web') {
    const before = JSON.parse(known(c.id, actor.email)?.seen || '[]');
    remember(c.id, actor.email, [...new Set([...before, ...hit.items.map((m) => m.id)])], false);
  }
  const noted = intake(c, actor.email); const ids = new Set(noted.map((m) => m.id));
  const on = !!getDb().prepare('SELECT mail_intake FROM people WHERE email = ?').get(actor.email)?.mail_intake;
  return { items: [...noted, ...hit.items.filter((m) => !ids.has(m.id))].sort((a, b) => b.date.localeCompare(a.date)), intake: on };
}

/** The sparing run: ONE search for this person over their open cases, never one per case. */
async function check(person) {
  const cases = getDb().prepare("SELECT id, number FROM cases WHERE phase NOT IN ('done', 'cancelled') AND (private = 0 OR created_by = ?) ORDER BY updated_at DESC, id DESC LIMIT 80").all(person);
  if (!cases.length) return;
  const mails = await search(person, `-from:me newer_than:30d {${cases.map((c) => `subject:${c.number}`).join(' ')}}`);
  for (const c of cases) {
    const found = mails.filter((m) => names(m.subject, c.number));
    if (!found.length) continue;
    const seen = JSON.parse(known(c.id, person)?.seen || '[]');
    if (found.some((m) => !seen.includes(m.id))) remember(c.id, person, seen, true);
  }
}

module.exports = { list, check, hasNew, markNew, search, parse, urlOf };
