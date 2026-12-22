'use strict';
/** Reading entries of any object: one with its history, or a filtered list. */
const { all } = require('./db');
const { OBJECTS } = require('./model');
const { resolve, only } = require('./values');
const { present } = require('./present');
const events = require('./events');
const page = require('./page');
const { fail } = require('./errors');

function object(key) {
  if (!Object.hasOwn(OBJECTS, key)) throw fail('Unbekanntes Objekt', 404);
  return OBJECTS[key];
}

function get(key, ref) {
  object(key);
  const row = resolve(key, ref);
  return { ...present(key, row), events: events.list([[key, row.id]]) };
}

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

module.exports = { get, list };
