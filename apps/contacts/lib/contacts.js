'use strict';
/**
 * The address book (21.12.2026): people and companies, each with a fixed number C + 6 digits (C000001) that other apps
 * (DMS creditor, contract partner in finance) link to. A person can belong to a company; links are stored once and read
 * from both sides. Nothing is deleted that others may point to: contacts are archived.
 */
const { getDb, nowIso, tx } = require('./db');
const addresses = require('./addresses');
const { fail } = require('./errors');

const TEXT = { name: 160, first_name: 80, last_name: 80, salutation: 40, email: 160, phone: 60, mobile: 60, website: 200, bic: 11, vat_id: 30, tax_no: 30, customer_no: 60, aliases: 500, note: 4000 };
const ROLES = { creditor: 'Kreditor', debtor: 'Debitor', insurer: 'Versicherung', bank: 'Bank', doctor: 'Arzt / Praxis', craftsman: 'Handwerker', authority: 'Behörde', property_manager: 'Hausverwaltung', tenant: 'Mieter', school: 'Schule / Kita', family: 'Familie', other: 'Sonstiges' };
// relation → [label from the contact, label from the other side]
const RELATIONS = { works_at: ['arbeitet bei', 'Mitarbeiter'], contact_for: ['Ansprechpartner bei', 'Ansprechpartner'], family: ['Familie', 'Familie'], related: ['verbunden mit', 'verbunden mit'] };
const numberOf = (id) => `C${String(id).padStart(6, '0')}`;
const cleanIban = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();
function ibanOk(v) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v)) return false;
  const n = (v.slice(4) + v.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0; for (const d of n) r = (r * 10 + Number(d)) % 97; return r === 1;
}
const row = (r, address) => (r ? addresses.overlay({ ...r, roles: r.roles ? r.roles.split(',') : [], archived: !!r.archived }, address) : null);

function fields(input, partial) {
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) if (input[k] !== undefined) out[k] = String(input[k] ?? '').trim().slice(0, max);
  if (input.type !== undefined || !partial) {
    if (!['person', 'company'].includes(input.type)) throw fail('Art: Person oder Firma');
    out.type = input.type;
  }
  if (input.iban !== undefined) { const v = cleanIban(input.iban); if (v && !ibanOk(v)) throw fail('Die IBAN stimmt nicht (Prüfziffer)'); out.iban = v; }
  if (input.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw fail('Die E-Mail-Adresse stimmt nicht');
  if (input.roles !== undefined) {
    const list = (Array.isArray(input.roles) ? input.roles : String(input.roles).split(',')).map((x) => String(x).trim()).filter(Boolean);
    if (list.some((x) => !ROLES[x])) throw fail('Unbekannte Rolle');
    out.roles = [...new Set(list)].join(',');
  }
  // A person's display name follows first and last name unless one is given.
  if ((out.first_name !== undefined || out.last_name !== undefined) && !out.name && (out.type || input._type) !== 'company') {
    const n = [out.first_name ?? input._first, out.last_name ?? input._last].filter(Boolean).join(' '); if (n) out.name = n;
  }
  if (!partial && !out.name) throw fail('Name fehlt');
  if (partial && out.name === '') throw fail('Name fehlt');
  return out;
}

function create(input, by) {
  const f = fields(input, false); const at = nowIso();
  const all = { ...f, created_by: String(by || ''), created_at: at, updated_at: at };
  const keys = Object.keys(all); const db = getDb();
  return get(tx(() => {
    const id = Number(db.prepare(`INSERT INTO contacts (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => all[k])).lastInsertRowid);
    db.prepare('UPDATE contacts SET number = ? WHERE id = ?').run(numberOf(id), id);
    addresses.writeLegacy(id, input);
    return id;
  }));
}

function update(id, input) {
  const before = get(id); if (!before) throw fail('Kontakt nicht gefunden', 404);
  const f = fields({ ...input, _type: input.type || before.type, _first: before.first_name, _last: before.last_name }, true);
  if (input.archived !== undefined) f.archived = input.archived ? 1 : 0;
  const keys = Object.keys(f);
  tx(() => {
    if (keys.length) getDb().prepare(`UPDATE contacts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => f[k]), nowIso(), before.id);
    addresses.writeLegacy(before.id, input);
  });
  return get(before.id);
}

/** By id or number (C000001). With links in both directions and all addresses. */
function get(ref) {
  const s = String(ref || '').trim().toUpperCase();
  const found = getDb().prepare(/^C\d{6}$/.test(s) ? 'SELECT * FROM contacts WHERE number = ?' : 'SELECT * FROM contacts WHERE id = ?').get(/^C\d{6}$/.test(s) ? s : Number(s));
  if (!found) return null;
  const r = row(found, addresses.currentMain(found.id).get(found.id));
  const links = getDb().prepare(`SELECT l.id, l.relation, l.note, l.contact_id = ? AS own, c.id AS other_id, c.number, c.name, c.type FROM contact_links l
    JOIN contacts c ON c.id = CASE WHEN l.contact_id = ? THEN l.other_id ELSE l.contact_id END WHERE l.contact_id = ? OR l.other_id = ? ORDER BY c.name`).all(r.id, r.id, r.id, r.id);
  return { ...r, addresses: addresses.list(r.id), links: links.map((l) => ({ id: l.id, relation: l.relation, label: RELATIONS[l.relation]?.[l.own ? 0 : 1] || l.relation, note: l.note, contact: { id: l.other_id, number: l.number, name: l.name, type: l.type } })) };
}

/** Search over name, number, aliases, city, e-mail, IBAN; filters type, role, archived. */
function list({ q = '', type = '', role = '', archived = false } = {}) {
  const where = ['archived = ?']; const args = [archived ? 1 : 0];
  if (type) { where.push('type = ?'); args.push(type); }
  if (role) { where.push("(',' || roles || ',') LIKE ?"); args.push(`%,${role},%`); }
  for (const w of String(q).trim().split(/\s+/).filter(Boolean)) {
    where.push(`(name LIKE ? OR number LIKE ? OR aliases LIKE ? OR email LIKE ? OR iban LIKE ?
      OR EXISTS (SELECT 1 FROM contact_addresses WHERE contact_id = contacts.id AND kind = 'main' AND ${addresses.CURRENT} AND city LIKE ?))`);
    const like = `%${w}%`; const t = addresses.today(); args.push(like, like, like, like, `%${cleanIban(w)}%`, t, t, like);
  }
  const current = addresses.currentMain();
  const items = getDb().prepare(`SELECT * FROM contacts WHERE ${where.join(' AND ')} ORDER BY name COLLATE NOCASE LIMIT 2000`).all(...args).map((r) => row(r, current.get(r.id)));
  const counts = getDb().prepare("SELECT count(*) AS all_, sum(type = 'company') AS company, sum(type = 'person') AS person FROM contacts WHERE archived = 0").get();
  return { items, counts: { all: counts.all_, company: counts.company || 0, person: counts.person || 0 } };
}

function link(id, otherRef, relation, note = '') {
  const a = get(id); const b = get(otherRef);
  if (!a || !b) throw fail('Kontakt nicht gefunden', 404);
  if (a.id === b.id) throw fail('Ein Kontakt kann nicht mit sich selbst verknüpft werden');
  if (!RELATIONS[relation]) throw fail('Unbekannte Verknüpfung');
  getDb().prepare('INSERT OR IGNORE INTO contact_links (contact_id, other_id, relation, note, created_at) VALUES (?, ?, ?, ?, ?)').run(a.id, b.id, relation, String(note).slice(0, 200), nowIso());
  return get(a.id);
}
const unlink = (linkId) => getDb().prepare('DELETE FROM contact_links WHERE id = ?').run(Number(linkId)).changes > 0;

/** For other apps: the contact a name or IBAN belongs to (IBAN first, then name or alias, exact, case-insensitive). */
function match({ name = '', iban = '' } = {}) {
  const db = getDb(); const i = cleanIban(iban);
  if (i) { const r = db.prepare('SELECT id FROM contacts WHERE iban = ? AND archived = 0').all(i); if (r.length === 1) return get(r[0].id); }
  const n = String(name).trim().toLowerCase(); if (!n) return null;
  const hits = db.prepare('SELECT id, name, aliases FROM contacts WHERE archived = 0').all().filter((c) => c.name.toLowerCase() === n || c.aliases.split(/[;,\n]/).some((a) => a.trim().toLowerCase() === n));
  return hits.length === 1 ? get(hits[0].id) : null;
}

module.exports = { create, update, get, list, link, unlink, match, numberOf, ROLES, RELATIONS, ibanOk };
