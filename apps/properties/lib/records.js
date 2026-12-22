'use strict';
/** Create, change, archive and restore any object. The rules of the model live in the database; this turns their refusals into German. */
const { all, one, run, nowIso } = require('./db');
const guarded = require('./refusals');
const { OBJECTS } = require('./model');
const { parse, resolve, only } = require('./values');
const { write, succeed, retire, reopen, revive, unique } = require('./lifecycle');
const deposit = require('./deposit-check');
const meter = require('./meter-check');
const { checkRow, derive, personOnly, replacedOrder, furtherOf, versionedOnly, houseMoneyContract, wegName } = require('./record-rules');
const { assignedAccount, unitsOf, dayOf } = require('./computed');
const { present } = require('./present');
const { addDays } = require('./dates');
const events = require('./events');
const { get, list } = require('./record-list');
const { fail } = require('./errors');

function object(key) {
  if (!Object.hasOwn(OBJECTS, key)) throw fail('Unbekanntes Objekt', 404);
  return OBJECTS[key];
}

function values(o, input, partial) {
  only(input, [...Object.keys(o.fields), partial ? 'version' : 'external_key'], 'Unbekanntes Feld');
  const out = {};
  for (const [name, d] of Object.entries(o.fields)) {
    // computed by the app; a counter booking repeats what it takes back
    if (d.server && input[name] !== undefined && !input.reverses) throw fail(`${d.label}: wird berechnet, nicht eingegeben`);
    if (!partial || input[name] !== undefined) out[name] = parse(d, input[name]) ?? d.fallback ?? null;
  }
  return out;
}

function checkTarget(o, row) {
  if (o.exactlyOne && o.exactlyOne.filter((n) => row[n] !== null && row[n] !== undefined).length !== 1) {
    throw fail(`${o.label}: genau eine Zuordnung angeben (${o.exactlyOne.map((n) => OBJECTS[n].label).join(', ')})`);
  }
}

/** A stored contact name belongs to its number: a new number drops it unless a new name comes with it. */
const CONTACTS = { contact_ref: 'contact_label', provider_ref: 'provider_label', authority_ref: 'authority_label', guarantor_ref: 'guarantor_label' };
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

/** A new cash deposit is meant to lie where the assignment for deposits says, unless the input says otherwise. */
function withAccount(o, input, v) {
  if (o.key !== 'deposit' || input.bank_account !== undefined || v.kind !== 'cash') return;
  const a = one('SELECT * FROM agreement WHERE id = ?', v.agreement);
  const on = dayOf(a);
  const hit = assignedAccount(a, unitsOf(a, on)[0], 'deposit', on);
  if (hit) v.bank_account = one('SELECT id FROM bank_account WHERE number = ?', hit.number).id;
}

function insert(o, input, actor) {
  const externalKey = String(input.external_key || '').slice(0, 120) || null;
  if (externalKey) {
    const known = one(`SELECT * FROM "${o.key}" WHERE created_by = ? AND external_key = ?`, actor.email, externalKey);
    if (known) return { row: known, duplicate: true };
  }
  const v = values(o, withRole(o, input), false);
  if (o.key === 'charge') v.contract = contractOfCharge(v, actor);
  if (o.key === 'cost_item' && v.allocatable === null) v.allocatable = one('SELECT allocatable FROM cost_types WHERE key = ?', v.cost_type).allocatable;
  Object.assign(v, derive(o, v, input));
  personOnly(o, v, actor);
  const replaced = o.key === 'standing_order' ? replacedOrder(v) : null;
  checkTarget(o, v);
  checkRow(o, v, v);
  withAccount(o, input, v);
  if (o.key === 'deposit_movement') deposit.movement(v);
  if (o.key === 'deposit_settlement') deposit.settlement(v);
  if (o.key === 'meter_reading') meter.reading(v);
  unique(o, v);
  succeed(o, v, actor);
  if (replaced) write(o, replaced, { valid_to: addDays(v.valid_from, -1) }, actor);
  const all_ = { ...v, external_key: externalKey, created_by: actor.email, created_at: nowIso(), updated_by: actor.email, updated_at: nowIso() };
  const keys = Object.keys(all_);
  const id = Number(run(`INSERT INTO "${o.key}" (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => all_[k])).lastInsertRowid);
  const number = `${o.prefix}-${String(id).padStart(4, '0')}`;
  run(`UPDATE "${o.key}" SET number = ? WHERE id = ?`, number, id);
  events.add(o.key, id, actor, { kind: 'create', next: number });
  // the further obligations of an order go on with its new version
  if (replaced) for (const item of furtherOf(replaced, number)) insert(object('standing_order_item'), item, actor);
  return { row: one(`SELECT * FROM "${o.key}" WHERE id = ?`, id), duplicate: false };
}

/** The contract the version of house money hangs on; the first version of a unit makes it. */
function contractOfCharge(v, actor) {
  const known = houseMoneyContract(v.unit);
  if (known) return known.id;
  const unit = one('SELECT number FROM unit WHERE id = ?', v.unit);
  const weg = wegName(v.unit);
  const { row } = insert(object('contract'), { unit: unit.number, type: 'service', subtype: 'house_money', title: 'Hausgeld', provider_label: weg.weg_name || `WEG ${weg.name}` }, actor);
  return row.id;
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

function changeable(key) {
  const o = object(key);
  if (o.immutable) throw fail(`${o.label} wird ${o.counter === 'corrects' ? 'korrigiert' : 'storniert'}, nicht geändert`, 403);
  return o;
}

function current(o, ref, input) {
  const row = resolve(o.key, ref);
  if (input?.version !== undefined && Number(input.version) !== row.version) throw fail('Jemand hat den Eintrag inzwischen geändert. Bitte neu laden.', 409, { code: 'version' });
  return row;
}

function update(key, ref, input, actor) {
  const o = changeable(key);
  if (o.readonly) throw fail(`${o.label} wird über die Nebenkosten-Vorschau geändert`, 403);
  return guarded(() => {
    if (input.version === undefined) throw fail('version fehlt');
    const row = current(o, ref, input);
    if (row.archived_at) throw fail('Archivierte Einträge zuerst wiederherstellen', 409);
    const changes = values(o, input, true);
    renamed(row, changes);
    // a confirmation by phone belongs to the number that was confirmed
    if (key === 'bank_account' && changes.iban !== undefined && changes.iban !== row.iban) Object.assign(changes, { phone_confirmed_on: null, phone_confirmed_by: null });
    Object.assign(changes, derive(o, { ...row, ...changes }, input));
    personOnly(o, changes, actor);
    const next = { ...row, ...changes };
    checkTarget(o, next);
    checkRow(o, next, Object.fromEntries(Object.entries(changes).filter(([n, val]) => val !== row[n])));
    versionedOnly(o, row, changes);
    unique(o, next);
    if (o.pending && row[o.pending.field] !== next[o.pending.field]) {
      if (next[o.pending.field] === o.pending.value) throw fail('Stand: Ein Beschluss wird nicht wieder zur Vorlage', 409);
      // the resolved draft now ends what was valid before it
      if (row[o.pending.field] === o.pending.value) succeed(o, next, actor);
    }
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
  const o = changeable(key);
  if (key === 'utility_line') throw fail('Positionen gehören fest zur Abrechnung', 403);
  if (key === 'repair_decision') throw fail('Die Entscheidung wird in der Nebenkosten-Vorschau geändert', 403);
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
    if (row.archived_at) { checkRow(o, row, {}); revive(o, row, actor, row.archived_at); }
    return present(key, resolve(key, row.id));
  });
}

module.exports = { create, update, archive, restore, get, list, guarded };
