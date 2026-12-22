'use strict';
/**
 * Mails of a case: those with its number in the subject, read in the person's own mailbox. The subject is a hint, not a
 * proof: finding a mail never changes a status or a payment.
 */
const { getDb, nowIso } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const gateway = require('./gateway');

const CACHE_MS = 2 * 60_000;
const cache = new Map();

/** "ID: … | Von: … | Betreff: … | <date> | Thread: …" lines of google_gmail_search. */
const parse = (text) => String(text || '').split('\n').map((l) => /^ID:\s*([\w-]+)\s*\|\s*Von:\s*(.*?)\s*\|\s*Betreff:\s*(.*?)\s*\|\s*(.*?)\s*\|\s*Thread:/.exec(l)).filter(Boolean)
  .map(([, id, from, subject, date]) => ({ id, from, subject, date: Number.isNaN(Date.parse(date)) ? '' : new Date(date).toISOString() }));

/** The number in brackets or on its own, never as part of a longer one. */
const names = (subject, number) => new RegExp(`(^|[^A-Za-z0-9])${number}(?![A-Za-z0-9])`).test(subject);

async function search(email, q) {
  return parse(await gateway.callTool(email, 'google_gmail_search', { query: q, maxResults: 25 }));
}

const known = (caseId, email) => getDb().prepare('SELECT seen, fresh FROM case_mail WHERE case_id = ? AND email = ?').get(caseId, email);
function remember(caseId, email, seen, fresh) {
  getDb().prepare('INSERT INTO case_mail (case_id, email, seen, fresh, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(case_id, email) DO UPDATE SET seen = excluded.seen, fresh = excluded.fresh, updated_at = excluded.updated_at')
    .run(caseId, email, JSON.stringify(seen.slice(-200)), fresh ? 1 : 0, nowIso());
}
const hasNew = (caseId, email) => !!known(caseId, email)?.fresh;

/** → { items } ; opened in the browser, what is listed counts as seen. */
async function list(ref, actor) {
  const c = load(ref, actor);
  const key = `${actor.email} ${c.number}`;
  let hit = cache.get(key);
  if (!hit || Date.now() - hit.at > CACHE_MS || (actor.via === 'web' && hasNew(c.id, actor.email))) {
    let mails;
    try { mails = await search(actor.email, `subject:${c.number}`); } catch (e) { throw fail(`E-Mails sind gerade nicht abrufbar: ${e.message}`.slice(0, 300), 502); }
    hit = { at: Date.now(), items: mails.filter((m) => names(m.subject, c.number)).map((m) => ({ ...m, sure: m.subject.includes(`[${c.number}]`), url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(actor.email)}#all/${m.id}` })) };
    if (cache.size > 500) cache.clear();
    cache.set(key, hit);
  }
  if (actor.via === 'web') {
    const before = JSON.parse(known(c.id, actor.email)?.seen || '[]');
    remember(c.id, actor.email, [...new Set([...before, ...hit.items.map((m) => m.id)])], false);
  }
  return { items: hit.items };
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

module.exports = { list, check, hasNew, parse };
