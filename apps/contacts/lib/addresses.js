'use strict';
/**
 * Addresses of a contact with history (22.12.2026). contact_addresses is the only source of truth: per kind the periods never
 * overlap, so at most one address is current. "Current" follows from the date in Europe/Berlin at read time (no night job);
 * valid_from NULL = since unknown, valid_to is the last day, NULL = open; ended_on keeps an end set by hand, so removing a
 * later entry does not reopen an address someone has moved out of. The columns street/zip/city/country of contacts
 * are a copy of the current main address, written on every change; reads never use them.
 */
const { getDb, nowIso, tx } = require('./db');
const { fail } = require('./errors');

const KINDS = { main: 'Wohnanschrift', postal: 'Postanschrift', billing: 'Rechnungsanschrift' };
const TEXT = { street: 160, zip: 12, city: 80, country: 60, addition: 160, note: 500 };
const LEGACY = ['street', 'zip', 'city', 'country'];
const CURRENT = '(valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?)';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin' }).format(new Date());
const shift = (iso, days) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const german = (iso) => iso.split('-').reverse().join('.');
const hasPlace = (a) => !!(a.street || a.zip || a.city);
const isEmpty = (a) => !hasPlace(a) && ['', 'Deutschland'].includes(a.country || '');

/** '' and null → null; else a real calendar day YYYY-MM-DD */
function day(value, label, field) {
  if (value === null || value === '') return null;
  const v = String(value);
  if (!/^(19|20|21)\d{2}-\d{2}-\d{2}$/.test(v)) throw fail(`${label} bitte als JJJJ-MM-TT`, 400, field);
  const time = Date.parse(`${v}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== v) throw fail(`${label}: Dieses Datum gibt es nicht`, 400, field);
  return v;
}
function texts(input, base = {}) {
  return Object.fromEntries(Object.entries(TEXT).map(([k, max]) => [k, input[k] === undefined ? base[k] ?? '' : String(input[k] ?? '').trim().slice(0, max)]));
}
function filled(a) {
  if (!hasPlace(a)) throw fail('Die Anschrift braucht Straße, PLZ oder Ort', 400, 'street');
  return a;
}

/** Last day of the entry before one that starts on nextFrom (none: open), never later than an end set by hand. */
const lastDayBefore = (before, nextFrom) => [before.ended_on, nextFrom && shift(nextFrom, -1)].filter(Boolean).sort()[0] ?? null;

const history = (contactId, kind) => getDb().prepare('SELECT * FROM contact_addresses WHERE contact_id = ? AND kind = ? ORDER BY valid_from').all(contactId, kind);
function insert(contactId, kind, a, from, to) {
  const at = nowIso(); const row = { contact_id: contactId, kind, ...a, valid_from: from, valid_to: to, created_at: at, updated_at: at };
  const keys = Object.keys(row);
  getDb().prepare(`INSERT INTO contact_addresses (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k]));
}
function change(id, values) {
  const keys = Object.keys(values);
  getDb().prepare(`UPDATE contact_addresses SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => values[k]), nowIso(), id);
}
const drop = (id) => getDb().prepare('DELETE FROM contact_addresses WHERE id = ?').run(id);

/** contact id → current main address */
function currentMain(contactId) {
  const t = today(); const one = contactId ? ' AND contact_id = ?' : '';
  const rows = getDb().prepare(`SELECT * FROM contact_addresses WHERE kind = 'main' AND ${CURRENT}${one}`).all(t, t, ...(contactId ? [contactId] : []));
  return new Map(rows.map((r) => [r.contact_id, r]));
}
/** The contact with street/zip/city/country of its current main address (empty without one). */
const overlay = (contact, a) => ({ ...contact, ...Object.fromEntries(LEGACY.map((k) => [k, a?.[k] ?? ''])) });
function mirror(contactId) {
  const a = currentMain(contactId).get(contactId);
  getDb().prepare('UPDATE contacts SET street = ?, zip = ?, city = ?, country = ?, updated_at = ? WHERE id = ?').run(...LEGACY.map((k) => a?.[k] ?? ''), nowIso(), contactId);
}

/** All addresses, newest first per kind, each with status current | future | past. */
function list(contactId) {
  const t = today();
  return getDb().prepare('SELECT * FROM contact_addresses WHERE contact_id = ? ORDER BY kind, valid_from DESC').all(contactId)
    .map((a) => ({ ...a, status: a.valid_from > t ? 'future' : a.valid_to && a.valid_to < t ? 'past' : 'current' }));
}

/**
 * A new address from valid_from (default today): the one before ends the day before, a later one limits the new one.
 * Backdated after one whose start is unknown, the dates do not say what is meant; entry says it: 'move' (as above) or
 * 'former' (valid_from..valid_to is an earlier address, the one until now starts the day after). Without it: 409 unknown_start.
 */
function add(contactId, input) {
  const kind = input.kind || 'main';
  if (!Object.hasOwn(KINDS, kind)) throw fail('Unbekannte Art der Anschrift');
  if (input.entry && !['move', 'former'].includes(input.entry)) throw fail('entry: Umzug oder frühere Anschrift (move | former)', 400, 'entry');
  const from = day(input.valid_from || today(), 'Gültig ab', 'valid_from');
  const a = filled(texts({ country: 'Deutschland', ...input }));
  return tx(() => {
    const rows = history(contactId, kind);
    if (rows.some((r) => r.valid_from === from)) throw fail(`Ab ${german(from)} gibt es schon eine ${KINDS[kind]}. Bitte diese korrigieren.`, 409, 'valid_from');
    const before = rows.filter((r) => !r.valid_from || r.valid_from < from).pop();
    const next = rows.find((r) => r.valid_from > from);
    const overlaps = before && (!before.valid_to || before.valid_to >= from);
    const unclear = overlaps && !before.valid_from && from < today();
    if (unclear && !input.entry) {
      throw Object.assign(fail('Der Beginn der bisherigen Anschrift ist unbekannt. Bitte angeben (entry): Umzug (move) oder frühere Anschrift (former).', 409), { reason: 'unknown_start' });
    }
    if (input.entry === 'former') addFormer(contactId, kind, a, from, day(input.valid_to ?? '', 'Gültig bis', 'valid_to'), unclear ? before : null, rows);
    else {
      if (overlaps) change(before.id, { valid_to: shift(from, -1) });
      insert(contactId, kind, a, from, next ? shift(next.valid_from, -1) : null);
    }
    mirror(contactId);
  });
}

/** An earlier address: in front of one with unknown start (that one begins the day after), otherwise only in a gap; nothing else moves. */
function addFormer(contactId, kind, a, from, to, current, rows) {
  if (!to) throw fail('Gültig bis fehlt', 400, 'valid_to');
  if (to < from) throw fail(`Gültig bis liegt vor Gültig ab (${german(from)})`, 400, 'valid_to');
  const limit = current?.valid_to && current.valid_to < today() ? current.valid_to : today();
  if (to >= limit) throw fail(`Gültig bis muss vor dem ${german(limit)} liegen${current ? ' (bisherige Anschrift)' : ''}`, 400, 'valid_to');
  const taken = rows.find((r) => r.id !== current?.id && (!r.valid_from || r.valid_from <= to) && (!r.valid_to || r.valid_to >= from));
  if (taken) throw fail('In diesem Zeitraum gibt es schon eine Anschrift. Bitte diese zuerst korrigieren.', 400, 'valid_from');
  insert(contactId, kind, a, from, to);
  if (current) change(current.id, { valid_from: shift(to, 1) });
}

function find(contactId, addressId) {
  const row = getDb().prepare('SELECT * FROM contact_addresses WHERE id = ? AND contact_id = ?').get(Number(addressId), contactId);
  if (!row) throw fail('Anschrift nicht gefunden', 404);
  const rows = history(contactId, row.kind); const i = rows.findIndex((r) => r.id === row.id);
  const before = rows[i - 1]; const next = rows[i + 1];
  return { row, before, next, linked: !!before && before.valid_to === shift(row.valid_from, -1) };
}

/** Correct an entry in place (typo, wrong date); the preceding entry follows a moved start. byHand: valid_to is an end. */
function correct(contactId, addressId, input, byHand = false) {
  return tx(() => {
    const { row, before, next, linked } = find(contactId, addressId);
    if (input.kind && input.kind !== row.kind) throw fail('Die Art lässt sich nicht ändern. Bitte entfernen und neu anlegen.');
    const from = input.valid_from === undefined ? row.valid_from : day(input.valid_from, 'Gültig ab', 'valid_from');
    const to = input.valid_to === undefined ? row.valid_to : day(input.valid_to, 'Gültig bis', 'valid_to');
    if (before) {
      if (!from) throw fail('Gültig ab fehlt', 400, 'valid_from');
      if (before.valid_from && from <= before.valid_from) throw fail(`Gültig ab muss nach dem ${german(before.valid_from)} liegen (Beginn der vorherigen Anschrift)`, 400, 'valid_from');
    }
    if (from && to && to < from) throw fail(`Gültig bis liegt vor Gültig ab (${german(from)})`, 400, 'valid_to');
    if (next && from && from >= next.valid_from) throw fail(`Gültig ab muss vor dem ${german(next.valid_from)} liegen (nächste Anschrift)`, 400, 'valid_from');
    if (next && (!to || to >= next.valid_from)) throw fail(`Gültig bis muss vor dem ${german(next.valid_from)} liegen (nächste Anschrift)`, 400, 'valid_to');
    const a = texts(input, row); if (isEmpty(a)) filled(a);
    change(row.id, { ...a, valid_from: from, valid_to: to, ended_on: byHand || to !== row.valid_to ? to : row.ended_on });
    // the one before follows a start that was right behind it, and gives way to one that now reaches into it (as in add)
    if (before && from !== row.valid_from && (linked || !before.valid_to || before.valid_to >= from)) change(before.id, { valid_to: lastDayBefore(before, from) });
    mirror(contactId);
  });
}

/** Moved out without a known new address: valid_to is the last day and has to be said. */
function end(contactId, addressId, input = {}) {
  if (!input.valid_to) throw fail('Letzter gültiger Tag fehlt', 400, 'valid_to');
  return correct(contactId, addressId, { valid_to: input.valid_to }, true);
}

/** An entry made by mistake: the directly preceding one is open again, up to the following one or its own end set by hand. */
function remove(contactId, addressId) {
  return tx(() => {
    const { row, before, next, linked } = find(contactId, addressId);
    drop(row.id);
    if (linked) change(before.id, { valid_to: lastDayBefore(before, next?.valid_from) });
    mirror(contactId);
  });
}

/**
 * street/zip/city/country written the old way (create, update): corrects the current main address or starts one. Emptying
 * street, zip and city ends it yesterday, whatever the country says; only one that began today goes away, it has no day to keep. Runs inside the caller's transaction.
 */
function writeLegacy(contactId, patch) {
  if (!LEGACY.some((k) => patch[k] !== undefined)) return;
  const current = currentMain(contactId).get(contactId);
  const a = texts(patch, current);
  if (current) {
    const last = shift(today(), -1);
    if (!isEmpty(a) && (hasPlace(a) || !hasPlace(current))) change(current.id, a);
    else if (current.valid_from > last) drop(current.id);
    else change(current.id, { valid_to: last, ended_on: last });
  } else if (!isEmpty(a) && (hasPlace(a) || !history(contactId, 'main').length)) {
    const rows = history(contactId, 'main'); const t = today();
    const next = rows.find((r) => r.valid_from > t);
    insert(contactId, 'main', { ...a, country: a.country || 'Deutschland' }, rows.length ? t : null, next ? shift(next.valid_from, -1) : null);
  }
  mirror(contactId);
}

module.exports = { KINDS, LEGACY, CURRENT, today, list, add, correct, end, remove, writeLegacy, currentMain, overlay };
