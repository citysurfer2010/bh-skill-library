'use strict';
/** What a case can be linked to: candidates with their exact id, from the app that owns it. The person (or tool) picks. */
const apps = require('./apps');
const query = require('./query');
const { fail } = require('./errors');

const euro = (cents) => (Number.isInteger(cents) ? `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2 })} €` : '');
const join = (...parts) => parts.filter(Boolean).join(' · ');
/** A source that searched itself answers with its hits and how many there are. */
const found = (items, total = items.length) => ({ searched: items, total });
const SOURCES = {
  unit: async (u) => (await apps.get('finance', '/units', u)).items.map((x) => ({ ref: x.unit_key, label: x.label || x.unit_key })),
  contract: async (u) => (await apps.get('finance', '/contracts', u)).items.map((x) => ({ ref: x.number, label: x.title, hint: join(x.number, x.partner_name) })),
  payment: async (u) => (await apps.get('finance', '/payments', u)).items.map((x) => ({ ref: String(x.id), label: join(x.payee || 'Zahlung', euro(x.amount_cents)), hint: join(x.reference, x.invoice_no) })),
  contact: async (u, q) => found((await apps.get('contacts', `/contacts?q=${encodeURIComponent(q)}`, u)).items.map((x) => ({ ref: x.number, label: x.name, hint: x.number }))),
  document: async (u, q) => { const d = await apps.get('dms', `/documents?q=${encodeURIComponent(q)}`, u); return found(d.items.map((x) => ({ ref: x.number, label: x.title, hint: join(x.number, x.sender_name) })), d.total); },
  building: async (u) => (await apps.get('dms', '/documents/buildings', u)).items.map((x) => ({ ref: x.ref, label: x.label || x.ref })),
  case: async (u, q, type) => { const l = query.list({ q, type, limit: 50 }, u); return found(l.items.map((x) => ({ ref: x.number, label: x.title, hint: join(x.number, x.status_label) })), l.total); },
};

async function search({ kind, q, type }, user) {
  const source = SOURCES[String(kind || '')];
  if (!source) throw fail('Suche geht für unit, building, contact, document, contract, payment und case; Mail, Drive-Datei und Link per Adresse verknüpfen');
  const text = String(q || '').trim().slice(0, 100);
  const all = await source(user, text, String(type || ''));
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  // contacts, documents and cases are searched by their app; finance has no search, so its lists are filtered here
  const hits = all.searched || all.filter((x) => words.every((w) => `${x.label} ${x.hint || ''} ${x.ref}`.toLowerCase().includes(w)));
  return { items: hits.slice(0, 50), total: all.total ?? hits.length };
}

module.exports = { search };
