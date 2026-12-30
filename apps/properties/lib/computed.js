'use strict';
/** What is derived from stored rows on every read and never written: rent, landlords and accounts of an agreement, state of a contract or deposit. */
const { all, one } = require('./db');
const { today, addMonths } = require('./dates');
const { ibanGroups, ibanShort } = require('./format');
const state = require('./deposit-state');
const meters = require('./meter-state');
const money = require('./obligations');

/** Rows of a validity period that count on a day (SQL condition with two parameters). */
const VALID = '(valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?)';

/** The day an agreement is read for: today, before its start the start, after its end the last day. */
function dayOf(a, now = today()) {
  if (a.start_on > now) return a.start_on;
  return a.end_on && a.end_on < now ? a.end_on : now;
}

/** Units of an agreement on a day, the flat or shop first; if none counts on that day, all of them. */
function unitsOf(a, on) {
  const rows = all(`SELECT u.*, au.role AS au_role, au.valid_from AS au_from, au.valid_to AS au_to FROM agreement_unit au JOIN unit u ON u.id = au.unit
    WHERE au.agreement = ? AND au.archived_at IS NULL ORDER BY CASE WHEN au.role IN ('main', 'commercial') THEN 0 ELSE 1 END, au.id`, a.id);
  const now = rows.filter((r) => (!r.au_from || r.au_from <= on) && (!r.au_to || r.au_to >= on));
  return now.length ? now : rows;
}

/** The day the money of an agreement is read for: before the start the day its first position counts. */
function rentDay(a, now = today()) {
  if (a.start_on <= now) return dayOf(a, now);
  const first = one('SELECT min(valid_from) AS d FROM term WHERE agreement = ? AND archived_at IS NULL', a.id).d;
  return first && first > a.start_on ? first : a.start_on;
}

/** Who rents on that day, as every list names them. */
function tenantsOn(agreementId, on) {
  return all(`SELECT * FROM agreement_party WHERE agreement = ? AND archived_at IS NULL AND ${VALID} ORDER BY id`, agreementId, on, on)
    .map((p) => p.contact_label || p.contact_ref).join(', ');
}

/** [level, id] from the closest place outwards. */
function placesOf(unit) {
  if (!unit) return [];
  return [['unit', unit.id], ['building', unit.building], ['property', one('SELECT property FROM building WHERE id = ?', unit.building).property]];
}

/** Owners on the day: those of the unit before those of the building before those of the property. */
function landlordsOf(unit, on) {
  for (const [level, id] of placesOf(unit)) {
    const owners = all(`SELECT number, contact_ref, contact_label, share_pct FROM property_role WHERE role = 'owner' AND archived_at IS NULL AND "${level}" = ? AND ${VALID} ORDER BY id`, id, on, on);
    if (owners.length) return owners.map((o) => ({ role: o.number, contact_ref: o.contact_ref, name: o.contact_label || o.contact_ref, share_pct: o.share_pct, level }));
  }
  return [];
}

const VALID_ACCOUNT = '(b.valid_from IS NULL OR b.valid_from <= ?) AND (b.valid_to IS NULL OR b.valid_to >= ?)';
const shownAccount = (row, more) => ({ ...row, iban: ibanGroups(row.iban), iban_short: ibanShort(row.iban), ...more });

/** The account of a purpose as assigned: to the agreement, else to its unit, building or property. */
function assignedAccount(a, unit, purpose, on) {
  for (const [level, id] of [['agreement', a.id], ...placesOf(unit)]) {
    const hit = one(`SELECT b.number, b.label, b.holder, b.iban, b.bic, b.bank_name, z.number AS assignment FROM account_assignment z JOIN bank_account b ON b.id = z.bank_account
      WHERE z.purpose = ? AND z."${level}" = ? AND z.archived_at IS NULL AND b.archived_at IS NULL AND ${VALID_ACCOUNT} AND (z.valid_from IS NULL OR z.valid_from <= ?) AND (z.valid_to IS NULL OR z.valid_to >= ?)
      ORDER BY coalesce(z.valid_from, '') DESC, z.id DESC`, purpose, id, on, on, on, on);
    if (hit) return shownAccount(hit, { level });
  }
  return null;
}

/** The deposit itself says where it lies (else where it is meant to lie); cash first. */
function depositAccount(a, on) {
  for (const d of all("SELECT * FROM deposit WHERE agreement = ? AND archived_at IS NULL AND kind <> 'guarantee' ORDER BY kind <> 'cash', id", a.id)) {
    const lies = one('SELECT account FROM deposit_ledger WHERE deposit = ? AND account IS NOT NULL GROUP BY account HAVING sum(amount) > 0 ORDER BY sum(amount) DESC', d.id)?.account;
    const id = lies || d.bank_account;
    const hit = id && one(`SELECT number, label, holder, iban, bic, bank_name FROM bank_account b WHERE id = ? AND archived_at IS NULL AND ${VALID_ACCOUNT}`, id, on, on);
    if (hit) return shownAccount(hit, { assignment: null, level: 'deposit', deposit: d.number });
  }
  return null;
}

/** Rent: the assignment. Deposit: the account of the deposit, the assignment only until there is one. */
const accountOf = (a, unit, purpose, on) => (purpose === 'deposit' && depositAccount(a, on)) || assignedAccount(a, unit, purpose, on);

/** Everything that counts on the day, per month; a rent reduction is taken off. */
function totalRent(a, on) {
  return one(`SELECT sum(CASE WHEN kind = 'reduction' THEN -amount_cents ELSE amount_cents END) AS total FROM term WHERE agreement = ? AND archived_at IS NULL AND ${VALID}`, a.id, on, on).total;
}

/**
 * The earliest day of the next increase of the cold rent: 15 months after the last adjustment or the start (§ 558 BGB, a
 * modernisation does not count), 12 months with an index rent (§ 557b), the next step of a stepped rent. A day in the past: possible now.
 */
function nextIncrease(a, now = today()) {
  if (a.draft || a.terminated_on || (a.end_on && a.end_on < now)) return null;
  const rents = all("SELECT valid_from, reason FROM term WHERE agreement = ? AND kind = 'cold_rent' AND archived_at IS NULL ORDER BY valid_from", a.id);
  if (a.rent_adjustment === 'stepped') return rents.find((t) => t.valid_from > now)?.valid_from || null;
  const last = rents.filter((t) => t.reason !== 'modernization').pop()?.valid_from;
  return addMonths(last && last > a.start_on ? last : a.start_on, a.rent_adjustment === 'index' ? 12 : 15);
}

/** Positions that do not fit the way the costs are settled: a hint, never a lock. */
function arrangementNotices(a, now = today()) {
  const kinds = new Set(all('SELECT kind FROM term WHERE agreement = ? AND archived_at IS NULL AND (valid_to IS NULL OR valid_to >= ?)', a.id, now).map((t) => t.kind));
  const advances = kinds.has('service_advance') || kinds.has('heating_advance');
  const flat = kinds.has('flat_fee');
  const wrong = [['service_advance', a.utility_arrangement, 'Betriebskosten'], ['heating_advance', a.heating_arrangement, 'Heizkosten']]
    .filter(([kind, agreed]) => kinds.has(kind) && agreed && agreed !== 'prepayment').map(([, agreed, label]) => `${label} als ${agreed === 'flat_rate' ? 'Pauschale' : 'Inklusivmiete'} vereinbart, aber eine Vorauszahlung erfasst.`);
  if (a.utility_arrangement === 'inclusive' && a.heating_arrangement === 'inclusive' && flat) wrong.push('Als Inklusivmiete vereinbart, aber eine Pauschale erfasst.');
  if ([a.utility_arrangement, a.heating_arrangement].includes('prepayment') && flat && !advances) wrong.push('Als Vorauszahlung mit Abrechnung vereinbart, aber nur eine Pauschale erfasst.');
  return wrong.length ? [{ severity: 'warning', code: 'arrangement_positions', text: wrong.join(' ') }] : [];
}

/** Two accounts receive the rent at the same place on the same day: only the later one is shown. */
function accountNotices(a, unit, on) {
  for (const [level, id] of [['agreement', a.id], ...placesOf(unit)]) {
    const hits = all(`SELECT DISTINCT b.number, b.label FROM account_assignment z JOIN bank_account b ON b.id = z.bank_account WHERE z.purpose = 'rent' AND z."${level}" = ? AND z.archived_at IS NULL AND b.archived_at IS NULL
      AND ${VALID_ACCOUNT} AND (z.valid_from IS NULL OR z.valid_from <= ?) AND (z.valid_to IS NULL OR z.valid_to >= ?)`, id, on, on, on, on);
    if (hits.length) return hits.length > 1 ? [{ severity: 'warning', code: 'two_rent_accounts', text: `Mehrere gültige Mietkonten: ${hits.map((h) => h.label).join(', ')}.` }] : [];
  }
  return [];
}

/** A running or coming tenancy with a rent but no account that receives it on that day. */
function noRentAccount(a, account, now = today()) {
  if (account || a.draft || (a.end_on && a.end_on < now) || !one("SELECT 1 FROM term WHERE agreement = ? AND kind = 'cold_rent' AND archived_at IS NULL", a.id)) return [];
  return [{ severity: 'warning', code: 'no_rent_account', text: 'Kein gültiges Mietkonto: ein gültiges Konto mit Zweck Mieteingang zuordnen.' }];
}

function agreement(a) {
  const on = dayOf(a);
  const unit = unitsOf(a, on)[0];
  const rent = accountOf(a, unit, 'rent', on);
  return { total_rent_cents: totalRent(a, rentDay(a)), fixed_term: !!a.end_on && !a.terminated_on, landlords: landlordsOf(unit, on),
    rent_account: rent, deposit_account: accountOf(a, unit, 'deposit', on), next_increase_on: nextIncrease(a), notices: [...arrangementNotices(a), ...accountNotices(a, unit, on), ...noRentAccount(a, rent)] };
}

const CONTRACT_STATUS = { upcoming: 'Künftig', running: 'Laufend', terminated: 'Gekündigt', ended: 'Beendet' };
const { PER_YEAR } = money;

/** The next maintenance: a date set by hand goes before, else the last one plus the interval. Without a last one it is unknown. */
function nextCheck(c) {
  if (c.next_check_manual_on && (!c.last_check_on || c.next_check_manual_on > c.last_check_on)) return c.next_check_manual_on;
  return c.check_interval_months && c.last_check_on ? addMonths(c.last_check_on, c.check_interval_months) : null;
}

function contract(c, now = today()) {
  // without a notice a contract that renews runs on past its first end
  const over = !!c.end_on && c.end_on < now && (!!c.terminated_on || !c.renewal_months);
  const status = over ? 'ended' : c.start_on && c.start_on > now ? 'upcoming' : c.terminated_on ? 'terminated' : 'running';
  const next = nextCheck(c);
  const factor = PER_YEAR[c.interval];
  return { status, status_label: CONTRACT_STATUS[status], next_check_on: next, next_check_label: next ? null : c.check_interval_months ? 'Unbekannt' : null,
    annual_cents: factor && c.cost_cents !== null && c.cost_cents !== undefined ? c.cost_cents * factor : null };
}

/** Receipt decides: a statement is done once it arrived; objections are possible for twelve months from then (§ 556 Abs. 3 BGB). */
function statement(s, now = today()) {
  const deadline = addMonths(s.period_to, 12);
  const superseded = !!one("SELECT 1 FROM utility_statement WHERE agreement = ? AND period_from = ? AND period_to = ? AND repairs_only = ? AND revision > ? AND status = 'released' AND archived_at IS NULL", s.agreement, s.period_from, s.period_to, s.repairs_only, s.revision);
  return { deadline, done: !!s.received_on, objection_until: s.received_on ? addMonths(s.received_on, 12) : null, late: (s.received_on || now) > deadline, superseded };
}

const ACCOUNT_STATE = { valid: 'Gültig', future: 'Künftig', ended: 'Beendet' };
function bankAccount(a, now = today()) {
  const state = a.valid_to && a.valid_to < now ? 'ended' : a.valid_from > now ? 'future' : 'valid';
  return { state, state_label: ACCOUNT_STATE[state], notices: require('./weg').notices(a), ...ibanLock(a) };
}

/** Whether saving another IBAN, or another kind or WEG, would be refused: the condition of the trigger itself (model/schema-sql). */
function ibanLock(a) {
  const { used, paid } = require('./model/schema-sql').ibanHolds();
  const held = one(`SELECT (${used}) AS used, (${paid}) AS paid FROM bank_account AS OLD WHERE OLD.id = ?`, a.id);
  const locked = !!(held.used || held.paid);
  const next = a.kind === 'weg' ? 'Für eine neue IBAN „Neues Konto ab …“.' : 'Für eine neue IBAN das Konto beenden (Gültig bis) und ein neues anlegen.';
  return { iban_locked: locked, iban_lock_reason: locked ? `Das Konto ist ${a.phone_confirmed_on ? 'bestätigt' : 'in Benutzung'}. ${next}` : null, weg_locked: !!held.paid };
}

/** House money: what counts today comes from the versions, the receiving account from the WEG account of today. */
function houseMoney(c, now = today()) {
  const rows = all(`SELECT amount_cents FROM charge WHERE contract = ? AND archived_at IS NULL AND ${money.COUNTS} AND valid_from <= ? AND (valid_to IS NULL OR valid_to >= ?)`, c.id, now, now);
  const monthly = rows.length ? rows.reduce((s, r) => s + r.amount_cents, 0) : null;
  const weg = require('./weg');
  const account = weg.wegAccount(weg.propertyOfUnit(c.unit), 'house_money', now);
  return { monthly_cents: monthly, annual_cents: monthly === null ? null : monthly * 12, weg_account: account ? account.number : null };
}
const contractOf = (c) => ({ ...contract(c), ...(c.subtype === 'house_money' ? houseMoney(c) : {}) });

const BY_OBJECT = { bank_account: bankAccount, agreement, contract: contractOf, utility_statement: statement, charge: money.charge, cost_statement: money.costStatement, deposit: state.deposit, deposit_claim: state.claim, deposit_movement: state.movement, deposit_settlement: state.settlement, meter: meters.meter, meter_reading: meters.reading };
const computed = (key, row) => (BY_OBJECT[key] ? BY_OBJECT[key](row) : {});

const living = (unit) => unit.kind === 'flat' || unit.kind === 'commercial';
/**
 * A flat or shop has its own papers. A parking space or cellar only as part ownership (not as a right of use or without a
 * right of its own); where the legal form is not entered, once a paper was kept for it.
 */
const expected = (unit, table) => living(unit) || (unit.legal_form ? unit.legal_form === 'part_ownership' : !!one(`SELECT 1 FROM ${table} WHERE unit = ? AND archived_at IS NULL`, unit.id));
const taxExpected = (unit) => expected(unit, 'tax_notice');
const statementExpected = (unit) => expected(unit, 'cost_statement');

module.exports = { computed, living, nextCheck, dayOf, rentDay, tenantsOn, landlordsOf, unitsOf, accountOf, assignedAccount, accountNotices, taxExpected, statementExpected };
