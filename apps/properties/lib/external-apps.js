'use strict';
/** What the other apps know: open cases and documents of a unit, contacts and documents to link, and the flats and contracts of finance. */
const apps = require('./apps');
const { all, one } = require('./db');
const { resolve, only } = require('./values');
const records = require('./records');
const page = require('./page');
const { fail } = require('./errors');

/** Cases and documents know a flat by the finance key (documents as a link into the DMS); without a match nothing is guessed. */
async function related(ref, user) {
  const u = resolve('unit', ref);
  if (!u.finance_unit_key) return { matched: false, cases: [], documents: [], errors: [] };
  const key = u.finance_unit_key; const errors = [];
  let cases = [];
  try {
    cases = (await apps.get('cases', `/cases?unit=${encodeURIComponent(key)}&phase=open,in_progress,waiting`, user)).items.map((c) => ({ number: c.number, title: c.title, status: c.status_label, due_on: c.due_on, url: `/cases/c/${c.number}` }));
  } catch (e) { errors.push(e.message); }
  // The DMS cannot be asked by flat from here: its own page of the flat shows the documents.
  const documents = [{ title: 'Dokumente dieser Wohnung im DMS', url: `/dms/p/${encodeURIComponent(`unit:${key}`)}` }];
  return { matched: true, cases, documents, errors };
}

const SOURCES = {
  contact: async (u, q) => (await apps.get('contacts', `/contacts?q=${q}`, u)).items.map((x) => ({ ref: x.number, label: x.name })),
  document: async (u, q) => (await apps.get('dms', `/documents?q=${q}`, u)).items.map((x) => ({ ref: x.number, label: x.title })),
  case: async (u, q) => (await apps.get('cases', `/cases?q=${q}&limit=200`, u)).items.map((x) => ({ ref: x.number, label: x.title })),
};

/** Candidates to link, searched by the app that owns them. */
async function targets(query, user) {
  only(query, ['kind', 'q', 'limit']);
  const { kind, q, limit } = query;
  const source = SOURCES[String(kind || '')];
  if (!source) throw fail('Suche geht für contact, document und case');
  return page(await source(user, encodeURIComponent(String(q || '').trim().slice(0, 100))), limit || 20);
}

/** Flats and contracts of finance that are not taken over yet, matched only by their fixed key. */
async function suggestions(user, limit) {
  const [units, contracts] = await Promise.all([apps.get('finance', '/units', user), apps.get('finance', '/contracts', user)]);
  const have = new Set(all('SELECT finance_unit_key AS k FROM unit WHERE finance_unit_key IS NOT NULL').map((r) => r.k));
  const taken = new Set(all('SELECT finance_ref AS k FROM contract WHERE finance_ref IS NOT NULL').map((r) => r.k));
  const flats = page(units.items.filter((u) => !have.has(u.unit_key)).map((u) => ({ ref: u.unit_key, label: u.label })), limit);
  const open = page(contracts.items.filter((c) => !taken.has(c.number) && c.status === 'active').map((c) => ({ ref: c.number, label: c.title, partner: c.partner_name, partner_ref: c.partner, contract_no: c.contract_no })), limit);
  return { units: flats.items, contracts: open.items, units_shown: flats.shown, contracts_shown: open.shown };
}

/** A finance flat for a unit that is already here: only the finance key is set. */
function connect(number, ref, user) {
  const u = resolve('unit', number);
  if (u.finance_unit_key) throw fail('Diese Einheit ist schon mit einer Wohnung aus Finanzen verbunden', 409);
  return records.update('unit', u.number, { finance_unit_key: ref, version: u.version }, user);
}

/**
 * Takes over one suggestion after the person confirmed it. input: { kind: 'unit', ref, building, unit_no, unit_kind, usage }
 * or { kind: 'unit', ref, unit } to connect a unit that is here
 * or { kind: 'contract', ref, type, property|building|unit }. A second run returns what is there.
 */
async function takeOver(input, user) {
  only(input, ['kind', 'ref', 'building', 'unit_no', 'unit_kind', 'usage', 'unit', 'property', 'type']);
  const ref = String(input.ref || '');
  const unit = input.kind === 'unit';
  if (!unit && input.kind !== 'contract') throw fail('kind ist unit oder contract');
  const known = one(unit ? 'SELECT number, archived_at FROM unit WHERE finance_unit_key = ?' : 'SELECT number, archived_at FROM contract WHERE finance_ref = ?', ref);
  if (known?.archived_at) throw fail(`${known.number} ist archiviert: bitte unter Archiv wiederherstellen`, 409);
  if (known && unit && input.unit && resolve('unit', input.unit).number !== known.number) throw fail(`Diese Wohnung aus Finanzen ist schon mit ${known.number} verbunden`, 409);
  if (known) return { ...records.get(unit ? 'unit' : 'contract', known.number), duplicate: true };
  const found = (await apps.get('finance', unit ? '/units' : '/contracts', user)).items.find((x) => (unit ? x.unit_key : x.number) === ref);
  if (!found) throw fail('Diesen Eintrag gibt es in Finanzen nicht', 404);
  if (unit && input.unit) return connect(input.unit, ref, user);
  if (unit) return records.create('unit', { building: input.building, unit_no: input.unit_no, kind: input.unit_kind || 'flat', usage: input.usage || 'rented', finance_unit_key: ref }, user);
  return records.create('contract', { property: input.property, building: input.building, unit: input.unit, type: input.type || 'other', title: found.title,
    provider_ref: /^C\d{6}$/.test(found.partner) ? found.partner : '', provider_label: found.partner_name, contract_no: found.contract_no, finance_ref: ref }, user);
}

module.exports = { related, targets, suggestions, takeOver };
