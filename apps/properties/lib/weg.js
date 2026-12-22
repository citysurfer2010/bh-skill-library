'use strict';
/**
 * The bank account of the owners' association (WEG): one per purpose on any day, chosen by the day of the payment and never by the
 * year that is settled. A change is a new account; the old one ends the day before and stays. The house money contracts point here by
 * the date, they store no account of their own.
 */
const { all, one } = require('./db');
const records = require('./records');
const apps = require('./apps');
const { resolve, only, yes, validDay } = require('./values');
const { present } = require('./present');
const { today, addDays } = require('./dates');
const { date, cleanIban, ibanGroups } = require('./format');
const { fail } = require('./errors');

const CHANGED = 'Bankverbindung geändert, bitte telefonisch bestätigen';

const historyOf = (propertyId, purpose) => all("SELECT * FROM bank_account WHERE kind = 'weg' AND weg_property = ? AND weg_purpose = ? AND archived_at IS NULL ORDER BY valid_from", propertyId, purpose);
const wegAccount = (propertyId, purpose, on = today()) => historyOf(propertyId, purpose).find((a) => a.valid_from <= on && (!a.valid_to || a.valid_to >= on)) || null;
const propertyOfUnit = (unitId) => one('SELECT b.property AS id FROM unit u JOIN building b ON b.id = u.building WHERE u.id = ?', unitId)?.id;

/** The account before this one of the same WEG and purpose. */
const predecessor = (a) => historyOf(a.weg_property, a.weg_purpose).filter((x) => x.id !== a.id && x.valid_from < a.valid_from).at(-1) || null;

/** A new account needs a call, and a gap between two accounts is pointed out. */
function notices(a) {
  if (a.kind !== 'weg' || !a.weg_property) return [];
  const before = predecessor(a);
  if (!before) return [];
  const out = [];
  if (!a.phone_confirmed_on) out.push({ severity: 'warning', code: 'iban_changed', text: `${CHANGED}.` });
  if (before.valid_to && addDays(before.valid_to, 1) < a.valid_from) {
    out.push({ severity: 'warning', code: 'account_gap', text: `Zwischen ${date(before.valid_to)} und ${date(a.valid_from)} ist kein Konto für diese WEG hinterlegt.` });
  }
  return out;
}

const unitByRef = (ref) => {
  const byKey = one('SELECT * FROM unit WHERE finance_unit_key = ?', String(ref));
  return byKey || resolve('unit', ref);
};

const short = (a) => ({ number: a.number, holder: a.holder, iban: a.iban, iban_display: ibanGroups(a.iban), bic: a.bic, bank_name: a.bank_name,
  valid_from: a.valid_from, valid_from_estimated: !!a.valid_from_estimated, valid_to: a.valid_to, phone_confirmed_on: a.phone_confirmed_on });

/** For BH Vorgänge and BH Finanzen: which account a payment of this flat goes to on a day (default today). Ref: unit number or finance key. */
function unitAccount(ref, query = {}) {
  only(query, ['on', 'purpose']);
  const on = query.on ? String(query.on) : today();
  if (!validDay(on)) throw fail('on: Datum als JJJJ-MM-TT');
  const purpose = query.purpose || 'house_money';
  if (!['house_money', 'reserve'].includes(purpose)) throw fail('purpose: house_money oder reserve');
  const unit = unitByRef(ref);
  const hit = wegAccount(propertyOfUnit(unit.id), purpose, on);
  return { unit: unit.number, on, purpose, account: hit ? short(hit) : null,
    notices: hit ? notices(hit) : [{ severity: 'warning', code: 'account_missing', text: `Für den ${date(on)} ist kein WEG-Konto hinterlegt.` }] };
}

/** An account seen in the bookings of the house money, to be confirmed by a person; nothing is stored. */
async function suggestion(ref, query, user) {
  const { suggest, ...asked } = query;
  const found = unitAccount(ref, asked);
  // the bookings are only read when asked for: BH Finanzen itself asks this route
  if (suggest !== '1' && suggest !== 'true') return found;
  const unit = unitByRef(ref);
  const contract = one("SELECT pay_account FROM contract WHERE unit = ? AND subtype = 'house_money' AND archived_at IS NULL", unit.id);
  const from = contract?.pay_account && one('SELECT iban FROM bank_account WHERE id = ?', contract.pay_account);
  if (!from) return { ...found, suggestion: null, checked: false, message: 'Am Hausgeldvertrag ist kein Zahlkonto hinterlegt.' };
  let items;
  try {
    const out = await apps.get('finance', `/bookings?iban=${from.iban}&from=${addDays(today(), -400)}&to=${today()}`, user);
    if (!Array.isArray(out.items)) throw fail('BH Finanzen antwortet nicht wie erwartet', 502);
    items = out.items;
  } catch (e) { return { ...found, suggestion: null, checked: false, message: `Buchungen konnten nicht geprüft werden: ${e.message}` }; }
  const paid = items.filter((b) => b.amount_cents < 0 && b.iban && /hausgeld|wohngeld/i.test(`${b.text || ''} ${b.counterparty || ''}`)).sort((a, b) => b.booked_on.localeCompare(a.booked_on));
  const last = paid[0];
  if (!last || cleanIban(last.iban) === found.account?.iban) return { ...found, suggestion: null, checked: true };
  const first = paid.filter((b) => cleanIban(b.iban) === cleanIban(last.iban)).at(-1);
  return { ...found, checked: true, notices: found.account ? [...found.notices, { severity: 'warning', code: 'iban_differs', text: `${CHANGED}.` }] : found.notices,
    suggestion: { iban: cleanIban(last.iban), holder: last.counterparty || '', weg_property: one('SELECT number FROM property WHERE id = ?', propertyOfUnit(unit.id)).number,
      weg_purpose: 'house_money', kind: 'weg', warning: `Neue IBAN seit ${date(first.booked_on)}. Erst die Verwaltung unter bekannter Nummer anrufen.`, valid_from: first.booked_on, valid_from_estimated: true, source_note: `Buchung vom ${date(last.booked_on)}` } };
}

// the confirmation by phone is stored with the account; the record rules let only a person at the browser say it
const NEW_ACCOUNT = ['iban', 'holder', 'label', 'bic', 'bank_name', 'source_note', 'valid_from_estimated', 'phone_confirmed_on', 'phone_confirmed_by'];

const PURPOSES = { house_money: 'Hausgeld', reserve: 'Rücklage' };

/**
 * The guided change at a WEG, all or nothing: from a day there is a new management (optional), a new house money account (optional).
 * The old management contract, role and account end the day before; the history stays.
 * preview: the same steps, then rolled back → what ends and what begins, and every refusal the change itself would give.
 */
function change(ref, input, actor) {
  only(input, ['preview', 'from', 'manager_ref', 'manager_label', 'purpose', ...NEW_ACCOUNT]);
  const from = String(input.from || '');
  if (!validDay(from)) throw fail('from: Datum als JJJJ-MM-TT');
  if (!input.manager_ref && !input.iban) throw fail('Neue Verwaltung (manager_ref) oder neues Konto (iban) angeben');
  const purpose = input.purpose || 'house_money';
  const end = addDays(from, -1);
  const dry = yes(input.preview);
  const rollback = new Error('preview');
  let out;
  const apply = () => {
    const property = resolve('property', ref);
    const done = { property: property.number, from, end_on: end, ends: [], starts: [] };
    const update = (key, row, values) => records.update(key, row.number, { ...values, version: row.version }, actor);
    if (input.manager_ref) {
      for (const c of all("SELECT * FROM contract WHERE property = ? AND type = 'management' AND archived_at IS NULL AND (end_on IS NULL OR end_on >= ?)", property.id, from)) {
        done.ends.push(`Vertrag ${c.title} (${c.provider_label || c.provider_ref || c.number})`);
        update('contract', c, { end_on: end });
      }
      for (const r of all("SELECT * FROM property_role WHERE property = ? AND role = 'manager' AND archived_at IS NULL AND (valid_to IS NULL OR valid_to >= ?)", property.id, from)) {
        done.ends.push(`Verwaltung ${present('property_role', r).title}`);
        update('property_role', r, { valid_to: end });
      }
      done.starts.push(`Verwaltung ${input.manager_label || input.manager_ref}`, 'Verwaltervertrag');
      records.create('property_role', { property: property.number, role: 'manager', contact_ref: input.manager_ref, contact_label: input.manager_label, valid_from: from }, actor);
      done.contract = records.create('contract', { property: property.number, type: 'management', title: 'Verwaltervertrag', provider_ref: input.manager_ref, provider_label: input.manager_label, start_on: from }, actor).number;
    }
    if (input.iban) {
      const before = wegAccount(property.id, purpose, from) || historyOf(property.id, purpose).at(-1);
      if (before && before.valid_from >= from) throw fail(`Das Konto ${before.number} gilt schon ab ${date(before.valid_from)}: ein späteres Datum wählen`, 409, { field: 'from' });
      if (before && (!before.valid_to || before.valid_to >= from)) {
        done.ends.push(`${PURPOSES[purpose]}-Konto ${before.label}, ${ibanGroups(before.iban)}`);
        update('bank_account', before, { valid_to: end });
      }
      const values = Object.fromEntries(NEW_ACCOUNT.filter((n) => input[n] !== undefined).map((n) => [n, input[n]]));
      values.holder ||= property.weg_name || `WEG ${property.name}`;
      values.label ||= `${purpose === 'reserve' ? 'Rücklage' : 'Hausgeld'} ${values.holder}`;
      const made = records.create('bank_account', { ...values, kind: 'weg', weg_property: property.number, weg_purpose: purpose, valid_from: from }, actor);
      done.account = present('bank_account', one('SELECT * FROM bank_account WHERE number = ?', made.number));
      done.starts.push(`${PURPOSES[purpose]}-Konto ${done.account.iban}`);
      done.notices = notices(one('SELECT * FROM bank_account WHERE number = ?', made.number));
    }
    out = done;
    if (dry) throw rollback;
  };
  try { records.guarded(apply); } catch (e) { if (e !== rollback) throw e; }
  if (!dry) return out;
  return { property: out.property, preview: true, from, end_on: end, ends: out.ends, starts: out.starts };
}

module.exports = { wegAccount, propertyOfUnit, unitAccount, suggestion, change, notices, CHANGED };
