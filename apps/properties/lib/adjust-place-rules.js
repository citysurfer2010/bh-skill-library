'use strict';
/**
 * The rules of a town (cap on increases, rent brake, rent table with its validity): entered in the app with their source, changed with
 * history, archived instead of deleted. Nothing is preset: a town without a rule gets no proposal.
 */
const { all, one, run, tx, nowIso } = require('./db');
const { only, validDay } = require('./values');
const { today } = require('./dates');
const { date } = require('./format');
const { fail } = require('./errors');
const events = require('./events');
const rules = require('./adjust-rules');

const OBJECT = 'adjust_rule';
const COLUMNS = ['rule', 'place', 'value', 'valid_from', 'valid_to', 'source', 'checked_on', 'uncertain', 'qualified'];
const clean = (v) => String(v ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 300);

const stored = () => all('SELECT * FROM adjust_rule WHERE archived_at IS NULL ORDER BY place COLLATE NOCASE, rule, valid_from, id');
/** A stored row in the shape the calculators read. */
const shaped = (r) => ({ key: r.rule, place: r.place, value: JSON.parse(r.value), from: r.valid_from, to: r.valid_to, source: r.source, checked_on: r.checked_on,
  uncertain: !!r.uncertain, ...(r.rule === 'rent_table' ? { qualified: !!r.qualified } : {}) });
/** The rules in force for calculations: those of all of Germany from the code, those of the towns from the database. */
const every = () => [...rules.RULES, ...stored().map(shaped)];
const list = () => stored().map((r) => ({ id: r.id, version: r.version, ...shaped(r), history: events.list([[OBJECT, r.id]], 50) }));

function valueOf(rule, v) {
  if (rule === 'cap') { if (!rules.CAP_PCT.includes(v)) throw fail(`Kappungsgrenze: ${rules.CAP_PCT.join(' oder ')} (Prozent)`); return v; }
  if (rule === 'rent_brake') { if (typeof v !== 'boolean') throw fail('Mietpreisbremse: true (gilt) oder false (gilt nicht)'); return v; }
  if (!clean(v)) throw fail('Name und Ausgabe des Mietspiegels fehlen');
  return clean(v);
}
const day = (v, label) => {
  if (v && !validDay(String(v))) throw fail(`${label}: Datum als JJJJ-MM-TT`);
  return v || '';
};

function rowOf(input) {
  if (!rules.PLACE_KEYS.includes(input.rule)) throw fail(`rule ist ${rules.PLACE_KEYS.join(', ')}`);
  const place = clean(input.place);
  if (!place || place === '*') throw fail('Ort fehlt');
  const source = clean(input.source);
  if (!source) throw fail('Quelle (Fundstelle) fehlt');
  const checked = day(input.checked_on, 'Geprüft am');
  if (!checked || checked > today()) throw fail('Geprüft am: Datum, nicht in der Zukunft');
  const from = day(input.valid_from, 'Gilt ab');
  const to = day(input.valid_to, 'Gilt bis');
  if (from && to && from > to) throw fail('„Gilt bis“ liegt vor „Gilt ab“');
  return { rule: input.rule, place, value: JSON.stringify(valueOf(input.rule, input.value)), valid_from: from, valid_to: to, source, checked_on: checked,
    uncertain: input.uncertain ? 1 : 0, qualified: input.rule === 'rent_table' && input.qualified ? 1 : 0 };
}

/** Two rules of one kind for one town never hold on the same day: which one counts would be a guess. */
function free(row, id) {
  const clash = stored().find((r) => r.id !== id && r.rule === row.rule && rules.norm(r.place) === rules.norm(row.place)
    && (!r.valid_from || !row.valid_to || r.valid_from <= row.valid_to) && (!r.valid_to || !row.valid_from || r.valid_to >= row.valid_from));
  if (clash) throw fail(`Für ${clash.place} gibt es in diesem Zeitraum schon eine solche Regel${clash.valid_to ? ` (bis ${date(clash.valid_to)})` : ''}: bitte diese ändern oder archivieren.`, 409, { code: 'overlap' });
}

/**
 * input: { kind: 'place_rule', rule, place, value, valid_from?, valid_to?, source, checked_on, uncertain?, qualified? } creates;
 * with id and version it changes; { kind: 'place_rule', id, version, archive: true } archives. A person only.
 */
function save(input, actor) {
  only(input, ['kind', 'id', 'version', 'archive', ...COLUMNS]);
  tx(() => {
    const old = input.id === undefined ? null : one('SELECT * FROM adjust_rule WHERE id = ? AND archived_at IS NULL', Number(input.id));
    if (input.id !== undefined && !old) throw fail('Diese Regel gibt es nicht mehr', 404);
    if (old && input.version !== old.version) throw fail('Die Regel wurde inzwischen geändert: bitte neu öffnen.', 409, { code: 'version' });
    const stamp = [actor.email, nowIso()];
    if (input.archive) {
      if (!old) throw fail('id fehlt');
      run('UPDATE adjust_rule SET archived_at = ?, updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?', stamp[1], ...stamp, old.id);
      events.add(OBJECT, old.id, actor, { kind: 'archive' });
      return;
    }
    const row = rowOf(input);
    free(row, old?.id);
    const values = COLUMNS.map((c) => row[c]);
    if (!old) {
      const made = run(`INSERT INTO adjust_rule (${COLUMNS.join(', ')}, created_by, created_at, updated_by, updated_at) VALUES (${Array(COLUMNS.length + 4).fill('?').join(', ')})`, ...values, ...stamp, ...stamp);
      events.add(OBJECT, Number(made.lastInsertRowid), actor, { kind: 'create', next: row.source });
      return;
    }
    const changed = COLUMNS.filter((c) => String(row[c]) !== String(old[c]));
    if (!changed.length) return;
    run(`UPDATE adjust_rule SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?`, ...values, ...stamp, old.id);
    for (const c of changed) events.add(OBJECT, old.id, actor, { kind: 'change', field: c, old: old[c], next: row[c] });
  });
}

module.exports = { all: every, list, save };
