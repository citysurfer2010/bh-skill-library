'use strict';
/**
 * Where the name templates are kept (docs/METADATA.md, „Bezeichnung und Dateiname“): table name_templates, one row per level
 *   scope 'default' (key '') · 'category' (key = category code) · 'doc_type' (key = 'category/type')
 * title_tpl / file_tpl: NULL = inherit. Per field the most exact level that is set wins: doc_type, then category, then default, then BUILTIN.
 * The start values (seed, once) give what the former fixed rules gave: invoices are named by the service, year documents carry the year.
 */
const { getDb, nowIso } = require('./db');
const templates = require('./templates');
const categories = require('./categories');
const docTypes = require('./doc-types');

const BUILTIN = {
  title_tpl: '{Dokumentart|"Dokument"} {Rechnungsnummer|Vertragsnummer} – {Bezug|Vertrag|Person|Betreff|Absender}',
  file_tpl: '{Datum:JJMMTT}_{Absender:60}_{Art:60}_{Bezug:80}',
};
const YEAR_TITLE = BUILTIN.title_tpl.replace('{Rechnungsnummer|Vertragsnummer}', '{Rechnungsnummer|Vertragsnummer|Zeitraum:JJJJ}');
// minutes and invitations have no billing period: the year of the date stands for it
const MEETING_TITLE = BUILTIN.title_tpl.replace('{Rechnungsnummer|Vertragsnummer}', '{Zeitraum:JJJJ|Datum:JJJJ}');
const INVOICE_TITLE = (base) => `{Betreff} || ${base}`;
const FIELDS = ['title_tpl', 'file_tpl'];
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const db = () => getDb();

const keyOf = (category, type) => `${category}/${type}`;
const rowOf = (scope, key) => db().prepare('SELECT scope, key, title_tpl, file_tpl, updated_by, updated_at FROM name_templates WHERE scope = ? AND key = ?').get(scope, key) || null;
const rows = () => db().prepare('SELECT scope, key, title_tpl, file_tpl, updated_by, updated_at FROM name_templates').all().map((r) => ({ ...r }));

/** [{ field → { value, from } }]: what applies to a level; skip = a level left out (the preview of a field that is going to inherit) */
function resolve(category, type, skip = null, lookup = rowOf) {
  const chain = [['doc_type', category && type ? keyOf(category, type) : null], ['category', category || null], ['default', '']]
    .filter(([scope, key]) => key !== null && !(skip && skip.scope === scope && skip.key === key)).map(([scope, key]) => ({ scope, key, row: lookup(scope, key) }));
  const out = {};
  for (const f of FIELDS) { const hit = chain.find((c) => c.row && c.row[f]); out[f] = hit ? { value: hit.row[f], from: hit.scope === 'default' ? 'Standard' : hit.scope === 'category' ? 'Kategorie' : 'Dokumentart' } : { value: BUILTIN[f], from: 'Standard' }; }
  return out;
}

/** a level must exist: default, a category, a type of its category */
function checkLevel(scope, key) {
  if (scope === 'default' && key === '') return { category: null, type: null };
  if (scope === 'category' && categories.exists(key)) return { category: key, type: null };
  const [category, type] = String(key).split('/');
  if (scope === 'doc_type' && docTypes.valid(category, type)) return { category, type };
  throw fail('Ebene unbekannt');
}

/** input: { title_tpl, file_tpl } (null or empty = inherit); both are checked first, nothing is saved when one is wrong */
function save(scope, key, input, who) {
  checkLevel(scope, key);
  const next = {};
  for (const f of FIELDS) {
    const v = input[f] === undefined ? undefined : String(input[f] ?? '').trim();
    next[f] = v === undefined ? (rowOf(scope, key)?.[f] ?? null) : v ? templates.validate(v) : null;
  }
  const at = nowIso();
  if (!next.title_tpl && !next.file_tpl && scope !== 'default') db().prepare('DELETE FROM name_templates WHERE scope = ? AND key = ?').run(scope, key);
  else db().prepare('INSERT INTO name_templates (scope, key, title_tpl, file_tpl, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(scope, key) DO UPDATE SET title_tpl = excluded.title_tpl, file_tpl = excluded.file_tpl, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
    .run(scope, key, next.title_tpl, next.file_tpl, String(who || ''), at);
  return rowOf(scope, key);
}

/** All levels read once, for a run over many documents (name-apply.js): the same results without a query per document */
function snapshot() {
  const map = new Map(rows().map((r) => [`${r.scope}|${r.key}`, r])); const lookup = (scope, key) => map.get(`${scope}|${key}`) || null;
  return { title: (doc) => templates.render(resolve(doc.main_cat, doc.doc_type, null, lookup).title_tpl.value, doc), file: (doc) => templates.render(resolve(doc.main_cat, doc.doc_type, null, lookup).file_tpl.value, doc, { file: true }) };
}

/** doc: a document with `links`; over = templates to use instead of the stored ones (preview) */
const renderTitle = (doc, over = {}) => templates.render(over.title_tpl || resolve(doc.main_cat, doc.doc_type).title_tpl.value, doc);
const renderFile = (doc, over = {}) => templates.render(over.file_tpl || resolve(doc.main_cat, doc.doc_type).file_tpl.value, doc, { file: true });

// Types added after the first seed get their start value once of their own; a row a person has is left alone
const LATER = [['immobilien/heating_costs', YEAR_TITLE], ['immobilien/meeting_minutes', MEETING_TITLE], ['immobilien/meeting_invitation', MEETING_TITLE]];
function seedLater(conn) {
  for (const [key, tpl] of LATER) {
    const mark = `name_templates_seed:${key}`;
    if (conn.prepare('SELECT 1 FROM meta WHERE key = ?').get(mark)) continue;
    conn.prepare("INSERT OR IGNORE INTO name_templates (scope, key, title_tpl, file_tpl, updated_by, updated_at) VALUES ('doc_type', ?, ?, NULL, 'system', ?)").run(key, tpl, nowIso());
    conn.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(mark, nowIso());
  }
}

/** Start values, once (a level a person emptied later stays empty). Year documents get the year, invoices the service. */
function seed(conn) {
  if (conn.prepare("SELECT 1 FROM meta WHERE key = 'name_templates_seed'").get()) return seedLater(conn);
  const ins = conn.prepare('INSERT OR IGNORE INTO name_templates (scope, key, title_tpl, file_tpl, updated_by, updated_at) VALUES (?, ?, ?, NULL, ?, ?)');
  ins.run('default', '', BUILTIN.title_tpl, 'system', nowIso());
  conn.prepare("UPDATE name_templates SET file_tpl = ? WHERE scope = 'default' AND key = ''").run(BUILTIN.file_tpl);
  for (const [category, code, , , , kind] of docTypes.SEED) {
    const invoice = docTypes.isInvoice(code); const year = kind === 'year';
    if (invoice || year) ins.run('doc_type', keyOf(category, code), invoice ? INVOICE_TITLE(year ? YEAR_TITLE : BUILTIN.title_tpl) : YEAR_TITLE, 'system', nowIso());
  }
  conn.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('name_templates_seed', ?)").run(nowIso());
  seedLater(conn);
}

module.exports = { BUILTIN, snapshot, resolve, save, rows, rowOf, checkLevel, renderTitle, renderFile, seed, FIELDS };
