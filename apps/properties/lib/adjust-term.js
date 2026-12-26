'use strict';
/** An adjustment that takes effect becomes exactly one new `term` position; the one before ends the day before. */
const { all, one } = require('./db');
const records = require('./records');
const { write } = require('./lifecycle');
const { OBJECTS } = require('./model');
const { addDays } = require('./dates');
const { date } = require('./format');
const { fail } = require('./errors');
const { positionsOf, update, CONSENT } = require('./adjust-store');
const events = require('./events');

const REASON = { comparable: 'comparable', index: 'index', modernization: 'modernization', agreement: 'agreement', advance: 'after_statement' };

/** One position. → number of the new `term` */
function addOne(row, position, cents, actor) {
  const line = all('SELECT * FROM term WHERE agreement = ? AND kind = ? AND unit IS ? AND archived_at IS NULL ORDER BY valid_from', row.agreement, position.term_kind, position.unit);
  const later = line.find((t) => t.valid_from >= row.effective_on);
  if (later) throw fail(`Ab ${date(later.valid_from)} gibt es schon eine Position (${later.number}): bitte zuerst prüfen`, 409, { code: 'later_term' });
  const before = line.at(-1);
  const end = before?.valid_to || null;
  if (end && end < row.effective_on) throw fail(`Die bisherige Position endet schon am ${date(end)}: bitte die Vertragspositionen prüfen`, 409);
  // a position with its own end is cut here; the new one keeps that end
  if (end) write(OBJECTS.term, before, { valid_to: addDays(row.effective_on, -1) }, actor);
  const agreement = one('SELECT number FROM agreement WHERE id = ?', row.agreement).number;
  const unit = position.unit ? one('SELECT number FROM unit WHERE id = ?', position.unit).number : null;
  return records.create('term', { agreement, kind: position.term_kind, ...(unit ? { unit } : {}), amount_cents: cents, valid_from: row.effective_on, ...(end ? { valid_to: end } : {}),
    reason: REASON[row.type], note: row.number, ...(row.document_ref ? { document_ref: row.document_ref } : {}) }, actor).number;
}

/** Inside a transaction. cents: what was consented to, for a single position. → numbers of the new positions, comma separated */
function apply(row, cents, actor) {
  if (row.term_number) throw fail('Die neue Position ist schon angelegt', 409);
  const positions = positionsOf(row);
  return positions.map((p) => addOne(row, p, positions.length > 1 ? p.new_cents : cents, actor)).join(',');
}

const numbersOf = (row) => String(row.term_number || '').split(',').filter(Boolean);

/** Only while nothing is owed from the new positions: a booked month keeps them. */
const booked = (row) => numbersOf(row).some((number) => !!one(`SELECT 1 FROM ledger_item i WHERE i.agreement = ? AND i.reverses IS NULL AND NOT EXISTS (SELECT 1 FROM ledger_item r WHERE r.reverses = i.id)
  AND instr(coalesce(i.term_refs, ''), ?) > 0`, row.agreement, `"${number}"`));

const CHECK = 'Bitte zuerst die Vertragspositionen prüfen: die neue Position wurde von Hand geändert oder es folgt eine spätere.';
/** Changed by hand since it was made (amount or end), or followed by a later one of its kind: then nothing is taken back by itself. */
const touched = (row) => numbersOf(row).some((number) => {
  const t = one('SELECT * FROM term WHERE number = ?', number);
  if (!t || t.archived_at) return false;
  const changed = ['amount_cents', 'valid_to'].some((field) => {
    const first = one("SELECT old_value FROM events WHERE object = 'term' AND record = ? AND kind = 'change' AND field = ? ORDER BY id LIMIT 1", t.id, field);
    return !!first && first.old_value !== String(t[field] ?? '');
  });
  return changed || !!one('SELECT 1 FROM term WHERE agreement = ? AND kind = ? AND unit IS ? AND archived_at IS NULL AND valid_from > ?', t.agreement, t.kind, t.unit, t.valid_from);
});

/** Inside a transaction. */
function takeBack(row, actor) {
  if (!row.term_number) return;
  if (booked(row)) throw fail('Für die neue Miete ist schon ein Soll gebucht: nicht rückgängig. Bitte im Mieterkonto und an den Vertragspositionen korrigieren.', 409, { code: 'booked' });
  if (touched(row)) throw fail(CHECK, 409, { code: 'terms' });
  for (const number of numbersOf(row)) {
    const term = one('SELECT * FROM term WHERE number = ?', number);
    if (!term || term.archived_at) continue;
    records.archive('term', term.number, { version: term.version }, actor);
    // a position with its own end was cut for the new one: it gets that end back
    if (!term.valid_to) continue;
    const before = one('SELECT * FROM term WHERE agreement = ? AND kind = ? AND unit IS ? AND valid_to = ? AND archived_at IS NULL', term.agreement, term.kind, term.unit, addDays(term.valid_from, -1));
    if (before) write(OBJECTS.term, before, { valid_to: term.valid_to }, actor);
  }
}

/** A position is owed: by the declaration itself from receipt on, else by the consent. */
const owed = (row) => (row.status === 'delivered' && !CONSENT.includes(row.type)) || ['consented', 'partly_consented'].includes(row.status);
const note = (row, actor, old, next) => events.add('rent_adjustment', row.id, actor, { kind: 'change', field: 'term', old, next });

/** Inside a transaction. Takes the positions back while the tenancy ends, with the reason in the history. */
function hold(row, why, actor) {
  takeBack(row, actor);
  note(row, actor, row.term_number, `zurückgenommen: ${why}`);
  return update(row, { term_number: null }, actor);
}

/** Inside a transaction. Puts the positions back once the reason is gone, with the reason in the history. */
function restore(row, why, actor) {
  if (row.term_number || !owed(row)) return row;
  const numbers = apply(row, row.consented_cents ?? row.new_cents, actor);
  note(row, actor, '', `wieder angelegt (${numbers}): ${why}`);
  return update(row, { term_number: numbers }, actor);
}

module.exports = { CHECK, owed, hold, restore, apply, takeBack, booked, touched };
