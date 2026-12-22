'use strict';
/** Changing stored rows: writing with history, succession of validity periods, archive and restore with their parts. */
const { all, one, run, nowIso } = require('./db');
const { referencesTo } = require('./model');
const { resolve } = require('./values');
const events = require('./events');
const { addDays } = require('./dates');
const { fail } = require('./errors');

function write(o, row, changes, actor) {
  const keys = Object.keys(changes).filter((k) => changes[k] !== row[k]);
  if (!keys.length) return false;
  run(`UPDATE "${o.key}" SET ${keys.map((k) => `"${k}" = ?`).join(', ')}, updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?`, ...keys.map((k) => changes[k]), actor.email, nowIso(), row.id);
  const shown = (k, v) => { const d = o.fields[k]; return d?.type === 'ref' && v !== null ? one(`SELECT number FROM "${d.ref}" WHERE id = ?`, v).number : v; };
  for (const k of keys) events.add(o.key, row.id, actor, { kind: 'change', field: k, old: shown(k, row[k]), next: shown(k, changes[k]) });
  return true;
}

/** A double entry is refused with the number of the one that is there. */
function unique(o, row) {
  for (const cols of o.unique || []) {
    if (cols.some((c) => row[c] === null || row[c] === undefined)) continue;
    const live = cols.every((c) => o.permanent?.includes(c)) ? '' : ' AND archived_at IS NULL';
    const other = one(`SELECT number, archived_at FROM "${o.key}" WHERE ${cols.map((c) => `"${c}" = ?`).join(' AND ')} AND id <> ?${live}`, ...cols.map((c) => row[c]), row.id ?? 0);
    if (other) throw fail(`Diesen Eintrag gibt es schon: ${other.number}${other.archived_at ? ' (archiviert, bitte wiederherstellen)' : ''}`, 409);
  }
}

/** A draft (of house money) is no version of the series: it ends nothing and nothing ends it. */
const pending = (o, row) => !!o.pending && row[o.pending.field] === o.pending.value;
const inSeries = (o) => (o.pending ? ` AND "${o.pending.field}" IS NOT '${o.pending.value}'` : '');

/** Live rows of the same series (same unit and kind, same agreement and kind …) that started before this one. */
const before = (o, v, more, ...args) => all(`SELECT * FROM "${o.key}" WHERE ${o.succeeds.map((k) => `"${k}" IS ?`).join(' AND ')} AND archived_at IS NULL${inSeries(o)} AND valid_from < ? AND ${more}`,
  ...o.succeeds.map((k) => v[k]), v.valid_from, ...args);

/** A new term, charge or notice ends the open one before it, the day before it starts. */
function succeed(o, v, actor) {
  if (!o.succeeds || !v.valid_from || pending(o, v)) return;
  for (const row of before(o, v, 'valid_to IS NULL')) write(o, row, { valid_to: addDays(v.valid_from, -1) }, actor);
}

/** Parts (units, tenants, terms, items) go with their parent, with the same time stamp; everything else that points here blocks. */
function retire(o, row, actor, stamp) {
  for (const { object: other, name } of referencesTo(o.key)) {
    if (other.fields[name].loose) continue;
    const used = all(`SELECT * FROM "${other.key}" WHERE "${name}" = ? AND archived_at IS NULL`, row.id);
    if (!used.length) continue;
    if (other.immutable) {
      // never archived; once reversed or cancelled they no longer hold anything
      const open = used.filter((u) => (other.counter === 'reverses' ? !u.reverses : u.value !== null) && !one(`SELECT 1 FROM "${other.key}" WHERE "${other.counter}" = ?`, u.id));
      if (open.length) throw fail(`Erst ${other.label} ${other.counter === 'corrects' ? 'korrigieren' : 'stornieren'} (${open.map((u) => u.number).join(', ')})`, 409);
      continue;
    }
    if (other.partOf !== o.key) throw fail(`Erst ${other.label} archivieren (${used.map((u) => u.number).join(', ')})`, 409);
    for (const u of used) retire(other, u, actor, stamp);
  }
  write(o, row, { archived_at: stamp }, actor);
}

/** The last change of this row's end, from the history → { old_value, new_value } | undefined */
const lastEnd = (o, row) => one("SELECT old_value, new_value FROM events WHERE object = ? AND record = ? AND field = 'valid_to' ORDER BY id DESC LIMIT 1", o.key, row.id);

/**
 * Taking back a successor: the one it had ended gets its own former end again (from the history; none = open),
 * but never past the next entry that is there.
 */
function reopen(o, row, actor) {
  if (!o.succeeds || !row.valid_from || pending(o, row)) return;
  for (const prev of before(o, row, 'valid_to = ?', addDays(row.valid_from, -1))) {
    const change = lastEnd(o, prev);
    if (change?.new_value !== prev.valid_to) continue; // entered with this end, nobody moved it
    const next = one(`SELECT min(valid_from) AS d FROM "${o.key}" WHERE ${o.succeeds.map((k) => `"${k}" IS ?`).join(' AND ')} AND archived_at IS NULL${inSeries(o)} AND valid_from > ?`, ...o.succeeds.map((k) => row[k]), row.valid_from).d;
    const own = change.old_value || null;
    const limit = next && addDays(next, -1);
    write(o, prev, { valid_to: limit && (!own || own > limit) ? limit : own }, actor);
  }
}

/** A restored successor ends the predecessor again that had got its former end back. */
function close(o, row, actor) {
  if (!o.succeeds || !row.valid_from || pending(o, row)) return;
  const end = addDays(row.valid_from, -1);
  for (const prev of before(o, row, '(valid_to IS NULL OR valid_to >= ?)', row.valid_from)) {
    const change = lastEnd(o, prev);
    if (change?.old_value === end && change.new_value === (prev.valid_to || '')) write(o, prev, { valid_to: end }, actor);
  }
}

/** Brings back an entry and the parts that were archived together with it. */
function revive(o, row, actor, stamp) {
  for (const [name, d] of Object.entries(o.fields)) {
    if (d.type === 'ref' && !d.loose && row[name] !== null && resolve(d.ref, row[name]).archived_at) throw fail(`Erst ${d.label} wiederherstellen`, 409);
  }
  unique(o, row);
  close(o, row, actor);
  write(o, row, { archived_at: null }, actor);
  for (const { object: other, name } of referencesTo(o.key)) {
    if (other.partOf !== o.key) continue;
    for (const u of all(`SELECT * FROM "${other.key}" WHERE "${name}" = ? AND archived_at = ?`, row.id, stamp)) revive(other, u, actor, stamp);
  }
}

module.exports = { write, succeed, retire, reopen, revive, unique };
