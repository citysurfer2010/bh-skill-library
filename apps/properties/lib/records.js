'use strict';
/** Create, change, archive and restore any object. The rules of the model live in the database; this turns their refusals into German. */
const { tx, all, one, run, nowIso } = require('./db');
const { OBJECTS } = require('./model');
const { parse, resolve, only } = require('./values');
const { write, succeed, retire, reopen, revive, unique } = require('./lifecycle');
const { itemProblem } = require('./utility-calc');
const { present } = require('./present');
const events = require('./events');
const { fail } = require('./errors');

function object(key) {
  if (!Object.hasOwn(OBJECTS, key)) throw fail('Unbekanntes Objekt', 404);
  return OBJECTS[key];
}

/** Database refusals → messages; anything else stays an error. */
function guarded(fn) {
  try { return tx(fn); } catch (e) {
    const m = String(e.message);
    if (/OCCUPIED/.test(m)) throw fail('Für diese Einheit läuft in diesem Zeitraum schon ein Mietverhältnis', 409);
    const overlap = /OVERLAP:(.+)/.exec(m);
    if (overlap) throw fail(`${overlap[1]}: Der Zeitraum überschneidet sich mit einem vorhandenen Eintrag`, 409);
    if (/FROZEN/.test(m)) throw fail('Die Abrechnung ist freigegeben und bleibt unverändert', 409);
    if (/TERM_EARLY/.test(m)) throw fail('Mietpositionen dürfen nicht vor Vertragsbeginn liegen');
    if (/OWNER_SHARE/.test(m)) throw fail('Die Eigentümeranteile ergeben zusammen mehr als 100 %');
    if (/TAX_TWICE/.test(m)) throw fail('Die Grundsteuer wird nur als Bescheid erfasst, nicht als Kostenposten');
    if (/UNIQUE constraint/.test(m)) throw fail('Diesen Eintrag gibt es schon', 409);
    if (/CHECK constraint/.test(m)) throw fail('Die Angaben passen nicht zusammen (Zeitraum, Betrag oder Zuordnung prüfen)');
    throw e;
  }
}

function values(o, input, partial) {
  only(input, [...Object.keys(o.fields), partial ? 'version' : 'external_key'], 'Unbekanntes Feld');
  const out = {};
  for (const [name, d] of Object.entries(o.fields)) if (!partial || input[name] !== undefined) out[name] = parse(d, input[name]) ?? d.fallback ?? null;
  return out;
}

/** Rules of one row that the database does not state. */
function checkRow(o, row) {
  const problem = o.key === 'cost_item' && itemProblem(row);
  if (problem) throw fail(problem);
}

function checkTarget(o, row) {
  if (o.exactlyOne && o.exactlyOne.filter((n) => row[n] !== null && row[n] !== undefined).length !== 1) {
    throw fail(`${o.label}: genau eine Zuordnung angeben (${o.exactlyOne.map((n) => OBJECTS[n].label).join(', ')})`);
  }
}

/** A stored contact name belongs to its number: a new number drops it unless a new name comes with it. */
const CONTACTS = { contact_ref: 'contact_label', provider_ref: 'provider_label' };
function renamed(row, changes) {
  for (const [ref, label] of Object.entries(CONTACTS)) {
    if (changes[ref] !== undefined && changes[ref] !== row[ref] && (changes[label] === undefined || changes[label] === row[label])) changes[label] = null;
  }
}

/** Without a role the unit's kind decides: a flat is the main thing let, a parking space is a parking space. */
function withRole(o, input) {
  if (o.key !== 'agreement_unit' || input.role || !input.unit) return input;
  const { kind } = resolve('unit', input.unit);
  return { ...input, role: kind === 'flat' ? 'main' : kind };
}

function insert(o, input, actor) {
  const externalKey = String(input.external_key || '').slice(0, 120) || null;
  if (externalKey) {
    const known = one(`SELECT * FROM "${o.key}" WHERE created_by = ? AND external_key = ?`, actor.email, externalKey);
    if (known) return { row: known, duplicate: true };
  }
  const v = values(o, withRole(o, input), false);
  if (o.key === 'cost_item' && v.allocatable === null) v.allocatable = one('SELECT allocatable FROM cost_types WHERE key = ?', v.cost_type).allocatable;
  checkTarget(o, v);
  checkRow(o, v);
  unique(o, v);
  succeed(o, v, actor);
  const all_ = { ...v, external_key: externalKey, created_by: actor.email, created_at: nowIso(), updated_by: actor.email, updated_at: nowIso() };
  const keys = Object.keys(all_);
  const id = Number(run(`INSERT INTO "${o.key}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => all_[k])).lastInsertRowid);
  const number = `${o.prefix}-${String(id).padStart(4, '0')}`;
  run(`UPDATE "${o.key}" SET number = ? WHERE id = ?`, number, id);
  events.add(o.key, id, actor, { kind: 'create', next: number });
  return { row: one(`SELECT * FROM "${o.key}" WHERE id = ?`, id), duplicate: false };
}

/** input.children: { <object>: [fields] } creates the parts in the same step (an agreement with units, tenants and terms). */
function create(key, input, actor) {
  const o = object(key);
  if (o.readonly) throw fail(`${o.label} entsteht über die Nebenkosten-Vorschau`, 403);
  const { children = {}, ...own } = input;
  return guarded(() => {
    const { row, duplicate } = insert(o, own, actor);
    if (!duplicate) {
      for (const [childKey, list] of Object.entries(children)) {
        const child = object(childKey);
        if ((child.partOf !== key && !o.accepts?.includes(childKey)) || child.readonly || !Array.isArray(list)) throw fail(`${childKey} gehört nicht zu ${o.label}`);
        for (const c of list) insert(child, { ...c, [key]: row.number }, actor);
      }
    }
    return { ...present(key, row), ...(duplicate ? { duplicate: true } : {}) };
  });
}

function current(o, ref, input) {
  const row = resolve(o.key, ref);
  if (input?.version !== undefined && Number(input.version) !== row.version) throw fail('Jemand hat den Eintrag inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
  return row;
}

function update(key, ref, input, actor) {
  const o = object(key);
  if (o.readonly) throw fail(`${o.label} wird über die Nebenkosten-Vorschau geändert`, 403);
  return guarded(() => {
    if (input.version === undefined) throw fail('version fehlt');
    const row = current(o, ref, input);
    if (row.archived_at) throw fail('Archivierte Einträge zuerst wiederherstellen', 409);
    const changes = values(o, input, true);
    renamed(row, changes);
    const next = { ...row, ...changes };
    checkTarget(o, next);
    checkRow(o, next);
    unique(o, next);
    write(o, row, changes, actor);
    return present(key, resolve(key, row.id));
  });
}

/** version is required: nobody archives or restores what they have not seen. */
function seen(o, ref, input) {
  only(input, ['version']);
  if (input?.version === undefined || input.version === '') throw fail('version fehlt');
  return current(o, ref, input);
}

function archive(key, ref, input, actor) {
  const o = object(key);
  if (key === 'utility_line') throw fail('Positionen gehören fest zur Abrechnung', 403);
  return guarded(() => {
    const row = seen(o, ref, input);
    if (!row.archived_at) { retire(o, row, actor, nowIso()); reopen(o, row, actor); }
    return present(key, resolve(key, row.id));
  });
}

function restore(key, ref, input, actor) {
  const o = object(key);
  return guarded(() => {
    const row = seen(o, ref, input);
    if (row.archived_at) revive(o, row, actor, row.archived_at);
    return present(key, resolve(key, row.id));
  });
}

function get(key, ref) {
  object(key);
  const row = resolve(key, ref);
  return { ...present(key, row), events: events.list([[key, row.id]]) };
}

const page = require('./page');

/** What a person would search for: number, title, texts and the names behind references, not time stamps. */
const searchText = (o, r) => [r.number, r.title, ...Object.values(r.labels), ...Object.entries(o.fields).filter(([, d]) => ['text', 'contact', 'iban', 'doc'].includes(d.type)).map(([n]) => r[n])].join(' ').toLowerCase();

/** query: any reference or enum field as filter, q, archived=1, limit */
function list(key, query = {}) {
  const o = object(key);
  const filters = Object.entries(o.fields).filter(([, d]) => ['ref', 'enum', 'master', 'contact'].includes(d.type));
  only(query, ['q', 'archived', 'limit', ...filters.map(([n]) => n)]);
  const where = [query.archived === '1' ? 'archived_at IS NOT NULL' : 'archived_at IS NULL']; const args = [];
  for (const [name, d] of filters) {
    if (query[name] === undefined) continue;
    where.push(`"${name}" = ?`); args.push(d.type === 'ref' ? resolve(d.ref, query[name]).id : String(query[name]));
  }
  const rows = all(`SELECT * FROM "${key}" WHERE ${where.join(' AND ')} ORDER BY id`, ...args).map((r) => present(key, r));
  const words = String(query.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length ? rows.filter((r) => words.every((w) => searchText(o, r).includes(w))) : rows;
  return page(hits, query.limit || 25);
}

module.exports = { create, update, archive, restore, get, list, guarded };
