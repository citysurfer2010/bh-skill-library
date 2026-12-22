'use strict';
/** Rules of one entry that the database does not state, and what follows from other values of the same entry. */
const { all, one } = require('./db');
const { itemProblem } = require('./utility-calc');
const deposit = require('./deposit-check');
const meter = require('./meter-check');
const { addDays, today } = require('./dates');
const { date } = require('./format');
const { fail } = require('./errors');

const has = (v) => v !== null && v !== undefined;
const PURPOSES = { house_money: 'Hausgeld', reserve: 'Rücklage' };

/** One WEG, one purpose, one account on any day. */
function wegProblem(row) {
  if (row.kind !== 'weg') return has(row.weg_property) || has(row.weg_purpose) ? 'WEG und Zweck: nur beim WEG-Konto' : null;
  if (!has(row.weg_property) || !has(row.weg_purpose)) return 'WEG-Konto: Liegenschaft (WEG) und Zweck (Hausgeld oder Rücklage) fehlen';
  const other = one(`SELECT number, valid_from, valid_to FROM bank_account WHERE kind = 'weg' AND weg_property = ? AND weg_purpose = ? AND archived_at IS NULL AND id <> ?
    AND valid_from <= ? AND coalesce(valid_to, '9999-12-31') >= ?`, row.weg_property, row.weg_purpose, row.id ?? 0, row.valid_to || '9999-12-31', row.valid_from);
  return other ? `Für diese WEG gibt es im selben Zeitraum schon ein Konto für ${PURPOSES[row.weg_purpose]}: ${other.number} (ab ${date(other.valid_from)}). Erst dort „Gültig bis“ setzen.` : null;
}

/** House money: one contract per unit; amounts come from its versions, the receiving account from the WEG account of the day. */
function contractProblem(row) {
  if (row.subtype !== 'house_money') return null;
  if (row.type !== 'service' || !has(row.unit)) return 'Hausgeld: Dienstleistungsvertrag an einer Wohnung';
  if (has(row.cost_cents) || has(row.interval)) return 'Hausgeld: Beträge stehen in den Fassungen (Hausgeld, Rücklage), nicht am Vertrag';
  if (has(row.payee_account)) return 'Hausgeld: Das Empfängerkonto ist das WEG-Konto zum Stichtag (bei den Bankkonten pflegen)';
  const other = one("SELECT number FROM contract WHERE unit = ? AND subtype = 'house_money' AND archived_at IS NULL AND id <> ?", row.unit, row.id ?? 0);
  return other ? `Für diese Wohnung gibt es den Hausgeldvertrag schon: ${other.number}` : null;
}

const RULES = {
  cost_item: (row) => itemProblem(row) || (String(row.title || '').includes(':') ? 'Bezeichnung: ohne Doppelpunkt' : null) || (has(row.key_total) && !(row.key_total > 0) ? 'Schlüssel gesamt: größer als 0' : null)
    || (has(row.key_share) && has(row.key_total) && row.key_share > row.key_total ? 'Anteil am Schlüssel: nicht größer als der Schlüssel gesamt' : null),
  meter: meter.problem,
  unit: (row) => (row.legal_form && !['parking', 'cellar'].includes(row.kind) ? 'Rechtsform: nur bei Stellplatz oder Keller' : null),
  charge: (row) => (row.resolved_on && row.resolved_on > today() ? 'Beschlossen am: nicht in der Zukunft'
    : row.status === 'resolved' && !(row.resolved_on && row.document_ref) ? 'Stand: „Beschlossen“ braucht Beschlussdatum und Protokoll'
    : row.kind === 'special_levy' && row.valid_to !== row.valid_from ? 'Gültig bis: eine Sonderumlage ist einmalig (nur der Tag der Fälligkeit)' : null),
  cost_statement: (row) => (has(row.peak_cents) && has(row.paid_difference_cents) && row.balance_cents !== row.peak_cents + row.paid_difference_cents
    ? 'Saldo der Hausgeldabrechnung: ist Abrechnungsspitze plus Zahlungsdifferenz' : null),
  standing_order: (row) => (has(row.tax_notice) && has(row.contract) ? 'Dauerauftrag: höchstens eine Verpflichtung, weitere als eigene Einträge'
    : row.last_on && row.first_on && row.last_on < row.first_on ? 'Letzte Ausführung: nicht vor der ersten' : null),
  bank_account: wegProblem,
  contract: contractProblem,
};

/** An account that has ended is not chosen for new payments. */
function endedAccount(row, changes) {
  const from = row.valid_from && row.valid_from > today() && row.valid_to !== undefined && has(row.amount_cents) ? row.valid_from : today();
  for (const name of ['pay_account', 'payee_account']) {
    if (!has(changes[name])) continue;
    const a = one('SELECT number, valid_to FROM bank_account WHERE id = ?', changes[name]);
    if (a.valid_to && a.valid_to < from) return `Das Konto ${a.number} ist seit ${date(addDays(a.valid_to, 1))} beendet und kann nicht für neue Zahlungen gewählt werden`;
  }
  return null;
}

/** row: the entry as it will be; changes: what the caller sets (for a new one everything). */
function checkRow(o, row, changes) {
  const problem = (RULES[o.key] || ((r) => deposit.problem(o.key, r)))(row) || (['contract', 'tax_notice', 'standing_order'].includes(o.key) ? endedAccount(row, changes) : null);
  if (problem) throw fail(problem);
}

/** Usual maintenance intervals in months by the kind of contract. */
const CHECK_MONTHS = { heating_maintenance: 12, floor_heating: 12, smoke_detector: 12, lift: 24, legionella: 36 };

/** What follows from other values of the same entry. given: what the caller named. */
function derive(o, row, given) {
  const out = {};
  if (o.key === 'contract' && given.check_interval_months === undefined && !has(row.id) && CHECK_MONTHS[row.type]) out.check_interval_months = CHECK_MONTHS[row.type];
  if (o.key === 'charge' && row.kind === 'special_levy' && !row.valid_to) out.valid_to = row.valid_from;
  // the balance follows from the peak and the difference of the payments, once both are known
  if (o.key === 'cost_statement' && has(row.peak_cents) && has(row.paid_difference_cents) && given.balance_cents === undefined) out.balance_cents = row.peak_cents + row.paid_difference_cents;
  return out;
}

/** What only a person at the browser may say: that the bank was changed, or a number confirmed on the phone. */
const PERSON_ONLY = { charge: ['retro_settled_on'], standing_order: ['replaces', 'confirmed_on'], bank_account: ['phone_confirmed_on', 'phone_confirmed_by'] };
function personOnly(o, changes, actor) {
  if (actor.via === 'api' && (PERSON_ONLY[o.key] || []).some((n) => has(changes[n]))) throw fail('„In der Bank geändert“, „telefonisch bestätigt“ und „erledigt am“ sagt nur ein Mensch im Browser', 403);
  for (const n of ['confirmed_on', 'phone_confirmed_on', 'retro_settled_on']) if (changes[n] && changes[n] > today()) throw fail(`${o.fields[n].label}: nicht in der Zukunft`);
}

/** A new version of a standing order ends the one before it. → the replaced row | null */
function replacedOrder(v) {
  if (!v.replaces) return null;
  const old = one('SELECT * FROM standing_order WHERE id = ?', v.replaces);
  if (old.valid_to && old.valid_to < v.valid_from) throw fail('Ersetzt Fassung: diese Fassung ist schon beendet', 409);
  if (old.valid_from >= v.valid_from) throw fail('Gültig ab: nach dem Beginn der ersetzten Fassung');
  return old;
}

/** The further obligations of an order as input for its new version. */
const furtherOf = (order, number) => all('SELECT * FROM standing_order_item WHERE standing_order = ? AND archived_at IS NULL ORDER BY id', order.id)
  .map((item) => ({ standing_order: number, ...Object.fromEntries(['tax_notice', 'contract'].filter((n) => item[n] !== null)
    .map((n) => [n, one(`SELECT number FROM "${n}" WHERE id = ?`, item[n]).number])) }));

/** What a standing order says is changed by a new version, so that the history of the bank stays. */
const VERSIONED = ['method', 'pay_account', 'payee_account', 'amount_cents', 'interval', 'execution_day', 'valid_from', 'replaces', 'confirmed_on'];
function versionedOnly(o, row, changes) {
  if (o.key === 'standing_order' && VERSIONED.some((n) => changes[n] !== undefined && changes[n] !== row[n])) {
    throw fail('Änderungen am Auftrag als neue Fassung anlegen (ersetzt diese, mit „Gültig ab“)', 409);
  }
}

/** The house money contract of a unit → number | null */
const houseMoneyContract = (unitId) => one("SELECT number, id FROM contract WHERE unit = ? AND subtype = 'house_money' AND archived_at IS NULL", unitId);
const wegName = (unitId) => one('SELECT p.weg_name, p.name FROM unit u JOIN building b ON b.id = u.building JOIN property p ON p.id = b.property WHERE u.id = ?', unitId);

module.exports = { checkRow, derive, personOnly, replacedOrder, furtherOf, versionedOnly, houseMoneyContract, wegName, PURPOSES };
