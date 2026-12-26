'use strict';
/** Shared by the modules of the tenant accounts: the settings of an account, record numbers, names and the history. */
const { all, one, run, nowIso } = require('./db');
const { resolve } = require('./values');
const events = require('./events');
const { dayOf } = require('./computed');
const { fail } = require('./errors');
const { addDays, today } = require('./dates');
const { monthOf, firstOf } = require('./ledger-calendar');

const KINDS = { cold_rent: 'Kaltmiete', service_advance: 'Betriebskosten-Vorauszahlung', heating_advance: 'Heizkosten-Vorauszahlung', parking: 'Stellplatz', flat_fee: 'Pauschale', other: 'Sonstiges',
  reduction: 'Mietminderung', advance_offset: 'Vorauszahlung laut Abrechnung nicht geschuldet', opening: 'Anfangssaldo', utility_back: 'Nebenkosten-Nachzahlung', utility_credit: 'Nebenkosten-Guthaben', small_repair: 'Kleinreparatur', tenant_repair: 'Vom Mieter ausgelegte Reparatur',
  damage: 'Schaden', electricity: 'Stromkosten', cleaning: 'Reinigung', keys: 'Schlüssel', dunning_fee: 'Mahnkosten', return_debit_fee: 'Rücklastschriftgebühr', other_claim: 'Sonstige Forderung',
  refund: 'Erstattung', goodwill: 'Kulanz', waiver: 'Erlass', other_credit: 'Sonstige Gutschrift', deposit_offset: 'Verrechnung mit der Kaution',
  opening_offset: 'Vorauszahlung laut Abrechnung im Anfangssaldo' };

const PREFIX = { item: 'MP', payment: 'ZB', booking: 'MB' };
const numberOf = (what, id) => (id ? `${PREFIX[what]}-${String(id).padStart(4, '0')}` : null);
function idOf(what, ref) {
  const m = new RegExp(`^(?:${PREFIX[what]}-)?(\\d+)$`, 'i').exec(String(ref ?? '').trim());
  if (!m) throw fail(`Nummer wie ${PREFIX[what]}-0001 angeben`);
  return Number(m[1]);
}

/** Drafts and archived tenancies get nothing. */
const counts = (a) => !a.draft && !a.archived_at;
function agreementOf(ref, { write = false } = {}) {
  const a = resolve('agreement', ref);
  if (write && !counts(a)) throw fail('Entwürfe und archivierte Mietverhältnisse bekommen keine Buchungen', 409);
  return a;
}
const ledgerAgreements = () => all('SELECT * FROM agreement WHERE coalesce(draft, 0) = 0 AND archived_at IS NULL ORDER BY id');

/** The day the tenant accounts were switched on; kept once, by the first run. */
const enable = () => run("INSERT OR IGNORE INTO ledger_state (key, value) VALUES ('enabled_on', ?)", today());
const enabledOn = () => one("SELECT value FROM ledger_state WHERE key = 'enabled_on'")?.value || today();

/**
 * The settings of an account. It is only kept once a start of the ledger is set; ledger_from null = not set up.
 * A tenancy beginning after the accounts were switched on has complete bank data and begins with its contract.
 */
function settingsOf(a) {
  const row = one('SELECT * FROM ledger_account WHERE agreement = ?', a.id);
  return { ledger_from: row?.ledger_from || (a.start_on > enabledOn() ? monthOf(a.start_on) : null), opening_cents: row?.opening_cents || 0, opening_note: row?.opening_note || null, version: row?.version || 0 };
}

/**
 * The one cut between the opening balance and the ledger. A ledger kept from the begin of the contract (no opening balance) has no
 * time before it: money paid up to 90 days early (or since the signature) counts. Otherwise statement and manual postings dated
 * before the first month are part of the opening balance, and so is money booked more than ten days before it.
 * → { items: first day of postings ('' = all), money: first day of money }
 */
function cutoffOf(a) {
  const { ledger_from, opening_cents } = settingsOf(a);
  if (!ledger_from) return { items: '', money: '9999-12-31' };
  if (ledger_from <= monthOf(a.start_on) && !opening_cents) {
    const early = addDays(a.start_on, -90);
    return { items: '', money: a.signed_on && a.signed_on < early ? a.signed_on : early };
  }
  return { items: firstOf(ledger_from), money: addDays(firstOf(ledger_from), -10) };
}
const countsFrom = (a) => cutoffOf(a).money;
/** A statement or manual posting from before the cut is in the opening balance and does not count again. */
const counter = (a) => { const { items } = cutoffOf(a); return (i) => !items || !['statement', 'manual'].includes(i.source) || i.date >= items; };

const isSetUp = (a) => !!settingsOf(a).ledger_from;
function requireSetUp(a) {
  if (!isSetUp(a)) throw fail('Das Mieterkonto ist noch nicht eingerichtet: zuerst den Buchungsbeginn setzen', 409, { code: 'not_set_up' });
}

const tenantsOf = (a) => all("SELECT contact_label, contact_ref FROM agreement_party WHERE agreement = ? AND archived_at IS NULL AND (valid_to IS NULL OR valid_to >= ?) ORDER BY role <> 'tenant_main', id", a.id, dayOf(a))
  .map((p) => p.contact_label || p.contact_ref);
const unitLabel = (a) => all('SELECT u.number, u.unit_no FROM agreement_unit au JOIN unit u ON u.id = au.unit WHERE au.agreement = ? AND au.archived_at IS NULL ORDER BY au.id', a.id)
  .map((u) => u.unit_no || u.number).join(', ');

const note = (agreementId, actor, action, detail = '') => events.add('ledger', agreementId, actor, { kind: 'change', field: action, next: detail });

function insert(table, row) {
  const keys = Object.keys(row);
  return Number(run(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, ...keys.map((k) => row[k] ?? null)).lastInsertRowid);
}
const stamp = (actor) => ({ created_by: actor.email, created_at: nowIso() });

/** Items that are neither a reversal nor reversed. */
const liveItems = (agreementId) => all(`SELECT * FROM ledger_item i WHERE i.agreement = ? AND i.reverses IS NULL AND NOT EXISTS (SELECT 1 FROM ledger_item r WHERE r.reverses = i.id) ORDER BY i.date, i.id`, agreementId);

/** Credits that only take back a claim: they live exactly as long as that claim (or the opening balance) is booked and counted. */
const DEPENDENT = ['waiver', 'advance_offset', 'opening_offset'];
function countedItems(a) {
  const list = liveItems(a.id).filter(counter(a));
  const held = new Set(list.map((i) => i.slot || `i:${i.id}`));
  return list.filter((i) => !i.parent_slot || !DEPENDENT.includes(i.kind) || held.has(i.parent_slot));
}
/** Live credits that do not count because their claim is gone. */
function orphans(a) {
  const counted = new Set(countedItems(a).map((i) => i.id));
  return liveItems(a.id).filter(counter(a)).filter((i) => !counted.has(i.id));
}

function reverseItem(item, actor, reason) {
  const { id, reverses, reason: _old, created_by: _by, created_at: _at, ...copy } = item;
  return insert('ledger_item', { ...copy, amount_cents: -item.amount_cents, reverses: id, reason, ...stamp(actor) });
}

/** The key flags and assignments hold on to: the slot survives a recomputation, the row does not. */
const refOf = (item) => item.slot || `i:${item.id}`;
function itemOf(agreement, ref) {
  const id = idOf('item', ref);
  const item = countedItems(agreement).find((i) => i.id === id);
  if (!item) throw fail(`Posten ${numberOf('item', id)} gibt es in diesem Konto nicht (oder er ist storniert)`, 404);
  return item;
}

module.exports = { KINDS, numberOf, idOf, counts, agreementOf, ledgerAgreements, settingsOf, enable, isSetUp, requireSetUp, cutoffOf, countsFrom, counter, countedItems, orphans, tenantsOf, unitLabel, note, insert, stamp, liveItems, reverseItem, refOf, itemOf };
