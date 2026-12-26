'use strict';
/** The rent adjustment record MA-…: the statuses, the one place for transitions, new proposals and discarding. */
const { all, one, run, nowIso } = require('./db');
const guarded = require('./refusals');
const events = require('./events');
const { only, resolve, validDay } = require('./values');
const { today } = require('./dates');
const { euro, date } = require('./format');
const { fail } = require('./errors');
const facts = require('./adjust-facts');

const STATUS = { proposed: 'Vorschlag', checked: 'Freigegeben, nicht verschickt', sent: 'Verschickt', delivered: 'Zugegangen', consented: 'Zugestimmt', partly_consented: 'Teilweise zugestimmt', rejected: 'Abgelehnt',
  expired: 'Frist abgelaufen', effective: 'Wirksam', discarded: 'Verworfen' };
const TYPES = { step: 'Staffel', index: 'Index', comparable: 'Vergleichsmiete', modernization: 'Modernisierung', advance: 'Nebenkostenvorauszahlung', agreement: 'Vereinbarung' };
/** These need the tenant's consent. */
const CONSENT = ['comparable', 'agreement'];
const ANSWERS = ['consented', 'partly_consented', 'rejected'];
const NEXT = {
  // back to „checked“ or „sent“: a person corrects a day of dispatch or receipt entered by mistake
  proposed: ['checked', 'discarded'], checked: ['proposed', 'sent', 'discarded'], sent: ['checked', 'delivered', 'discarded'], delivered: ['sent', ...ANSWERS, 'expired', 'effective', 'discarded'],
  consented: ['effective', 'delivered', 'discarded'], partly_consented: ['effective', 'delivered', 'discarded'], rejected: ['consented', 'partly_consented', 'discarded'],
  expired: ['sent', ...ANSWERS, 'discarded'], effective: ['sent', 'delivered', 'discarded'], discarded: [],
};

const rowOf = (ref) => {
  const m = /^(?:MA-)?(\d+)$/i.exec(String(ref ?? '').trim());
  const row = m && one('SELECT * FROM adjust WHERE id = ?', Number(m[1]));
  if (!row) throw fail(`Mietanpassung ${ref || ''} nicht gefunden`, 404);
  return row;
};
function versioned(ref, input) {
  const row = rowOf(ref);
  if (input?.version === undefined || Number(input.version) !== row.version) throw fail('Die Mietanpassung wurde inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
  return row;
}

/** Columns only, no status change. */
function update(row, changes, actor) {
  const keys = Object.keys(changes);
  run(`UPDATE adjust SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_by = ?, updated_at = ?, version = version + 1 WHERE id = ?`, ...keys.map((k) => changes[k]), actor.email, nowIso(), row.id);
  return rowOf(row.id);
}

/** The only way a status changes. */
function move(row, to, actor, changes = {}, note = '') {
  const now = rowOf(row.id);
  if (now.version !== row.version) throw fail('Die Mietanpassung wurde inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
  if (!NEXT[now.status].includes(to)) throw fail(`Von „${STATUS[now.status]}“ geht es nicht zu „${STATUS[to]}“`, 409, { code: 'transition' });
  // only one open adjustment per position: reopening a closed one must not run into another
  if (['effective', 'discarded'].includes(now.status) && !['effective', 'discarded'].includes(to)) {
    const other = one("SELECT number FROM adjust WHERE agreement = ? AND id <> ? AND term_kind = ? AND coalesce(unit, 0) = ? AND status NOT IN ('effective', 'discarded')", now.agreement, now.id, now.term_kind, now.unit || 0);
    if (other) throw fail(`${other.number} ist zu dieser Position offen: erst ${other.number} abschließen oder verwerfen.`, 409, { code: 'open' });
  }
  events.add('rent_adjustment', row.id, actor, { kind: 'change', field: 'status', old: now.status, next: note ? `${to}: ${note}` : to });
  return update(now, { ...changes, status: to }, actor);
}

/** The positions a record or a calculation changes; both advances are one. */
const positionsOf = (x) => {
  const list = typeof x.positions === 'string' ? JSON.parse(x.positions) : x.positions;
  return list?.length ? list : [{ term_kind: x.term_kind, unit: x.unit, old_cents: x.old_cents, new_cents: x.new_cents }];
};
const keysOf = (x) => positionsOf(x).map((p) => `${p.term_kind}:${p.unit || 0}`);
const overlaps = (x, y) => (x.type === 'advance' && y.type === 'advance') || keysOf(x).some((k) => keysOf(y).includes(k));
const openFor = (agreementId, calc) => all("SELECT * FROM adjust WHERE agreement = ? AND status NOT IN ('effective', 'discarded') ORDER BY id", agreementId).find((r) => overlaps(r, calc)) || null;
const known = (agreementId, key) => !!one('SELECT 1 FROM adjust WHERE agreement = ? AND basis_key = ?', agreementId, key);

/** calc: what a calculator answered; stored with the record as it was. */
function insert(agreement, type, calc, more, actor) {
  const open = openFor(agreement.id, calc);
  if (open) throw fail(`Zu dieser Position ist schon eine Anpassung offen: MA-${String(open.id).padStart(4, '0')}`, 409, { code: 'open' });
  const stored = { lines: calc.lines, notes: calc.notes, base: calc.base || null, index: calc.index || null, statement: calc.statement || null, effect_months: calc.effect_months || null, inputs: more.inputs || null,
    reference: calc.reference ? { source: calc.reference.source, as_of: calc.reference.as_of, field: calc.reference.field, per_sqm_cents: calc.reference.per_sqm_cents, edition: calc.reference.edition, qualified: !!calc.reference.qualified } : null };
  const row = { agreement: agreement.id, type, term_kind: calc.term_kind, unit: calc.unit, status: 'proposed', old_cents: calc.old_cents, new_cents: more.new_cents ?? calc.new_cents, positions: calc.positions ? JSON.stringify(calc.positions) : null, send_from: calc.send_from,
    effective_on: calc.effective_on, origin: more.origin, basis_key: calc.basis_key || null, calc: JSON.stringify(stored), justification: more.justification || null, document_ref: more.document_ref || null,
    created_by: actor.email, created_at: nowIso(), updated_by: actor.email, updated_at: nowIso() };
  const keys = Object.keys(row);
  const id = Number(run(`INSERT INTO adjust (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => row[k] ?? null)).lastInsertRowid);
  run('UPDATE adjust SET number = ? WHERE id = ?', `MA-${String(id).padStart(4, '0')}`, id);
  events.add('rent_adjustment', id, actor, { kind: 'create', next: `${TYPES[type]}: ${euro(row.old_cents)} auf ${euro(row.new_cents)}` });
  return rowOf(id);
}

const COSTS = ['cost_cents', 'maintenance_cents', 'funding_cents'];
const MODERNIZATION = [...COSTS, 'announced_properly', 'announced_cents', 'index_exception'];
const FIELDS = ['type', 'new_cents', 'justification', 'document_ref', 'term_kind', 'effective_on', ...MODERNIZATION];

/** The hand entries of a modernisation, as far as given. */
function inputsOf(input) {
  const out = Object.fromEntries(MODERNIZATION.filter((k) => input[k] !== undefined && input[k] !== null).map((k) => [k, input[k]]));
  if (input.new_cents !== undefined) out.new_cents = input.new_cents;
  return out;
}

/** The calculation behind a request; for an agreement the person names position, amount and day. */
function calculation(ref, input) {
  only(input, FIELDS);
  const a = resolve('agreement', ref);
  const f = facts.factsOf(a, today());
  const type = String(input.type || '');
  if (!TYPES[type]) throw fail(`type: ${Object.keys(TYPES).join(', ')}`);
  if (input.announced_properly !== undefined && typeof input.announced_properly !== 'boolean') throw fail('announced_properly: true oder false');
  if (input.index_exception !== undefined) input.index_exception = String(input.index_exception).trim().slice(0, 500);
  for (const k of [...COSTS, 'announced_cents', 'new_cents']) if (input[k] !== undefined && !(Number.isSafeInteger(input[k]) && input[k] >= 0)) throw fail(`${k}: Betrag in ganzen Cent`);
  const late = (day) => (a.end_on && day > a.end_on ? [`Die Änderung würde erst nach dem Mietende am ${date(a.end_on)} wirken.`] : []);
  if (type === 'agreement') {
    const kind = input.term_kind || 'cold_rent';
    if (!['cold_rent', 'service_advance', 'heating_advance', 'parking', 'flat_fee', 'other'].includes(kind)) throw fail('term_kind: unbekannte Art');
    const current = f.terms.filter((t) => t.kind === kind && t.valid_from <= (input.effective_on || f.today) && (!t.valid_to || t.valid_to >= f.today)).at(-1);
    if (!validDay(String(input.effective_on)) || !input.effective_on.endsWith('-01') || input.effective_on <= f.today) throw fail('effective_on: ein künftiger Monatserster');
    const blockers = [...facts.blockersOf(f, type), ...facts.coming(f, kind, current?.unit), ...late(input.effective_on)];
    if (!current) blockers.push('Zu dieser Art gibt es keine laufende Position.');
    return { a, type, calc: { type, term_kind: kind, unit: current?.unit ?? null, old_cents: current?.amount_cents ?? null, new_cents: input.new_cents ?? null, max_cents: null, send_from: f.today, effective_on: input.effective_on,
      lines: current ? [`Vorschlag zur Vereinbarung: ${euro(current.amount_cents)} auf ${euro(input.new_cents ?? current.amount_cents)} ab ${date(input.effective_on)}.`] : [], notes: ['Wirkt nur mit Zustimmung des Mieters.'], blockers,
      possible: !blockers.length && input.new_cents !== undefined && input.new_cents !== current?.amount_cents } };
  }
  const calc = facts.calculate(f, type, type === 'modernization' ? inputsOf(input) : {});
  if (!calc) return { a, type, calc: { type, possible: false, lines: [], notes: [], blockers: ['Für diese Art gibt es zurzeit keine Grundlage (Vorauszahlung oder freigegebene Abrechnung fehlt).'] } };
  return { a, type, calc };
}

/** A proposal by a person or a tool. new_cents may ask for less than the maximum, never for more. */
function propose(ref, input, actor) {
  return guarded(() => {
    // the reason for an exception is entered by a person only
    if (actor.via === 'api' && input.index_exception !== undefined) throw fail('index_exception trägt nur eine Person in der App ein', 403);
    const { a, type, calc } = calculation(ref, input);
    if (type === 'step') throw fail('Staffeln gelten laut Vertrag: dafür gibt es keine Anpassung zum Verschicken');
    if (calc.blockers.length || !calc.possible) throw fail(calc.blockers.join(' ') || 'Kein neuer Betrag', 409, { code: 'blocked' });
    if (type === 'advance' && input.new_cents !== undefined) throw fail('Die Vorauszahlungen folgen den Kosten: ein abweichender Betrag nur als Vereinbarung');
    const amount = input.new_cents ?? calc.new_cents;
    if (calc.max_cents !== null && type !== 'agreement') {
      const [low, high] = [calc.old_cents, calc.max_cents].sort((x, y) => x - y);
      if (amount < low || amount > high || amount === calc.old_cents) throw fail(`new_cents: zwischen ${euro(low)} und ${euro(high)}`);
    }
    const justification = String(input.justification || '').trim().slice(0, 2000);
    if (['modernization', 'agreement'].includes(type) && !justification) throw fail('justification: Begründung bzw. Maßnahme beschreiben');
    if (input.document_ref && !/^D\d{6}$/.test(input.document_ref)) throw fail('document_ref: Dokumentnummer wie D000001');
    const inputs = type === 'modernization' ? inputsOf(input) : null;
    return insert(a, type, calc, { origin: 'manual', new_cents: amount, justification, document_ref: input.document_ref, inputs }, actor);
  });
}

const all_ = () => all('SELECT * FROM adjust ORDER BY id DESC');

module.exports = { positionsOf, overlaps, STATUS, TYPES, CONSENT, rowOf, versioned, update, move, insert, openFor, known, calculation, propose, all: all_ };
