'use strict';
/**
 * Suggestions (21.12.2026): who the family pays or receives money from, as finance knows it (payees of payment orders,
 * counterparties of bank bookings). Nothing becomes a contact by itself; Matti confirms or dismisses each one. A name already
 * in the address book (name, alias or IBAN) is not suggested. Dismissed ones stay dismissed.
 */
const { getDb, nowIso } = require('./db');
const contacts = require('./contacts');
const { call } = require('./app-caller');

const FINANCE = () => process.env.BH_FINANCE_URL || 'http://127.0.0.1:3302';
const LEGAL = /\b(gmbh|mbh|ag|kg|ohg|gbr|ug|e\.?\s?k\.?|e\.?\s?v\.?|se|co\.?|& co|kgaa|ltd|inc|sarl|bv|s\.?a\.?)\b/gi;
const COMPANY = /(gmbh|\bag\b|\bkg\b|\bug\b|e\.v\.|bank|sparkasse|versicherung|praxis|klinik|apotheke|stadtwerke|amt\b|finanzamt|kasse|verwaltung|service|immobilien|telekom|vodafone|amazon|paypal|gesellschaft|verband|verlag|schule|kita|zentrum|\bmvz\b|& |bäckerei|metzgerei|restaurant|café|cafe|hotel|markt|shop|handel|laden|studio|salon|friseur|werkstatt|autohaus|reinigung|tankstelle|optik|druckerei|physio|kanzlei|steuerber|notar|versand|apotheke|baumarkt|möbel|stiftung|club|verein)/i;
const PERSON = /^(dr\.?\s|prof\.?\s)?[A-ZÄÖÜ][a-zäöüß]+(-[A-ZÄÖÜ][a-zäöüß]+)?\s[A-ZÄÖÜ][a-zäöüß]+(-[A-ZÄÖÜ][a-zäöüß]+)?$/;

/** Same company with or without legal form, dots and case. */
const keyOf = (name) => String(name || '').toLowerCase().replace(LEGAL, ' ').replace(/[^a-z0-9äöüß]+/g, ' ').trim();
const typeOf = (name) => (COMPANY.test(name) || !PERSON.test(String(name).trim()) ? 'company' : 'person');

/** rows [{ name, iban, source, hits, total_cents, last_on }] → stored suggestions; → number of open ones. */
function absorb(rows) {
  const db = getDb(); const at = nowIso();
  const known = db.prepare('SELECT name, aliases, iban FROM contacts').all();
  const knownKeys = new Set(known.flatMap((c) => [c.name, ...c.aliases.split(/[;,\n]/)].map(keyOf).filter(Boolean)));
  const knownIbans = new Set(known.map((c) => c.iban).filter(Boolean));
  const merged = new Map();
  for (const r of rows) {
    const key = keyOf(r.name); if (!key || key.length < 3) continue;
    const m = merged.get(key) || { key, name: String(r.name).trim().slice(0, 160), iban: '', sources: new Set(), hits: 0, total: 0, last: null };
    if (r.iban && !m.iban) m.iban = String(r.iban).replace(/\s+/g, '').toUpperCase();
    m.sources.add(r.source); m.hits += Number(r.hits) || 0; m.total += Math.abs(Number(r.total_cents) || 0);
    if (r.last_on && (!m.last || r.last_on > m.last)) m.last = r.last_on;
    merged.set(key, m);
  }
  const up = db.prepare(`INSERT INTO suggestions (key, name, iban, type, sources, hits, total_cents, last_on, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET iban = CASE WHEN iban = '' THEN excluded.iban ELSE iban END, sources = excluded.sources, hits = excluded.hits,
    total_cents = excluded.total_cents, last_on = excluded.last_on, updated_at = excluded.updated_at`);
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const m of merged.values()) {
      if (knownKeys.has(m.key) || (m.iban && knownIbans.has(m.iban))) continue;
      up.run(m.key, m.name, m.iban, typeOf(m.name), [...m.sources].join(','), m.hits, m.total, m.last, at);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  return db.prepare("SELECT count(*) AS n FROM suggestions WHERE status = 'open'").get().n;
}

/** Asks finance for its counterparties (as the user, who must have finance access). */
async function refresh(user) {
  const data = await call(`${FINANCE()}/api/external/counterparties`, user.email, user.role);
  return { open: absorb(data.items || []), seen: (data.items || []).length };
}

const list = (status = 'open') => getDb().prepare('SELECT * FROM suggestions WHERE status = ? ORDER BY hits DESC, total_cents DESC, name LIMIT 1000').all(status);

/** Confirm: becomes a contact (type and name may be corrected), role Kreditor by default. */
function accept(id, { type, name, roles } = {}, by) {
  const s = getDb().prepare('SELECT * FROM suggestions WHERE id = ?').get(Number(id));
  if (!s) throw Object.assign(new Error('Vorschlag nicht gefunden'), { status: 404 });
  if (s.status !== 'open') throw Object.assign(new Error('Schon erledigt'), { status: 409 });
  const c = contacts.create({ type: type || s.type, name: name || s.name, iban: contacts.ibanOk(s.iban) ? s.iban : '', roles: roles || ['creditor'], aliases: name && name !== s.name ? s.name : '' }, by);
  getDb().prepare("UPDATE suggestions SET status = 'accepted', contact_id = ?, updated_at = ? WHERE id = ?").run(c.id, nowIso(), s.id);
  return c;
}
const dismiss = (id) => getDb().prepare("UPDATE suggestions SET status = 'dismissed', updated_at = ? WHERE id = ? AND status = 'open'").run(nowIso(), Number(id)).changes > 0;

module.exports = { refresh, absorb, list, accept, dismiss, keyOf, typeOf };
