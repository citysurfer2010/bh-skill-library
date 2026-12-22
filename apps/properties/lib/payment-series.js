'use strict';
/** What is owed regularly, as series over time: contracts (house money from its versions) and property tax per unit. */
const { all, one } = require('./db');
const { today, addDays } = require('./dates');
const { present } = require('./present');
const { date } = require('./format');
const money = require('./obligations');
const weg = require('./weg');

const { PER_YEAR } = money;
const within = (r, day) => (!r.valid_from || r.valid_from <= day) && (!r.valid_to || r.valid_to >= day);
const latest = (days) => days.filter((d) => d && d <= today()).sort().at(-1) || null;

const unitLabel = (id) => (id ? one('SELECT number, unit_no FROM unit WHERE id = ?', id) : null);

function contractSeries(c) {
  const house = c.subtype === 'house_money';
  const rows = house ? all('SELECT * FROM charge WHERE contract = ? AND archived_at IS NULL ORDER BY valid_from, id', c.id) : [];
  const counting = rows.filter((r) => r.status !== 'draft' && r.kind !== 'special_levy');
  const property = house ? weg.propertyOfUnit(c.unit) : null;
  const accounts = house ? all("SELECT valid_from FROM bank_account WHERE kind = 'weg' AND weg_property = ? AND weg_purpose = 'house_money' AND archived_at IS NULL", property) : [];
  const running = (day) => (!c.start_on || c.start_on <= day) && (!c.end_on || c.end_on >= day || (!c.terminated_on && !!c.renewal_months));
  const partsAt = (day) => counting.filter((r) => within(r, day)).map((r) => ({ label: r.kind === 'reserve' ? 'Rücklage' : 'Hausgeld', monthly_cents: r.amount_cents }));
  return {
    key: `contract:${c.id}`, object: 'contract', number: c.number, label: c.title, unit: unitLabel(c.unit), method: c.payment_method,
    pay_account: c.pay_account,
    yearly(day) {
      if (house) { const parts = partsAt(day); return parts.length ? parts.reduce((s, p) => s + p.monthly_cents, 0) * 12 : null; }
      return running(day) && c.cost_cents !== null && PER_YEAR[c.interval] ? c.cost_cents * PER_YEAR[c.interval] : null;
    },
    parts: partsAt,
    payee: (day) => (house ? weg.wegAccount(property, 'house_money', day)?.id ?? null : c.payee_account),
    changes: () => [...counting.map((r) => r.valid_from), ...accounts.map((a) => a.valid_from), ...(house ? [] : [c.start_on, c.end_on && addDays(c.end_on, 1)])].filter((d) => d && d > today()),
    since: () => latest(counting.map((r) => r.valid_from)),
    notices() {
      const drafts = rows.filter((r) => r.status === 'draft').map((r) => ({ severity: 'info', code: 'not_resolved', text: money.previewText(r) }));
      // the contract runs, but nothing says what is owed today
      if (!house || !running(today()) || partsAt(today()).length) return drafts;
      const ended = counting.map((r) => r.valid_to).filter((d) => d && d < today()).sort().at(-1);
      const from = ended ? addDays(ended, 1) : c.start_on;
      return [...drafts, { severity: 'warning', code: 'no_version', text: `Keine gültige Fassung${from && from <= today() ? ` ab ${date(from)}` : ''}: den beschlossenen Betrag (Wirtschaftsplan) erfassen.` }];
    },
  };
}

function taxSeries(unitId) {
  const rows = all('SELECT * FROM tax_notice WHERE unit = ? AND archived_at IS NULL ORDER BY valid_from, id', unitId);
  const at = (day) => rows.filter((r) => within(r, day)).at(-1) || null;
  const now = at(today()) || rows.at(-1);
  return {
    key: `tax:${unitId}`, object: 'tax_notice', number: now?.number, label: 'Grundsteuer', unit: unitLabel(unitId), method: now?.payment_method, pay_account: now?.pay_account,
    yearly: (day) => at(day)?.annual_cents ?? null,
    parts: (day) => (at(day) ? [{ label: 'Grundsteuer', monthly_cents: Math.round(at(day).annual_cents / 12) }] : []),
    payee: (day) => (at(day) || now)?.payee_account ?? null,
    changes: () => rows.map((r) => r.valid_from).filter((d) => d && d > today()),
    since: () => latest(rows.map((r) => r.valid_from)),
    notices: () => [],
  };
}

/** Every series that is or will be owed → Map key → series */
function allSeries() {
  const out = new Map();
  const add = (s) => { if (s.yearly(today()) !== null || s.changes().some((d) => s.yearly(d) !== null) || s.notices().length) out.set(s.key, s); };
  for (const c of all('SELECT * FROM contract WHERE archived_at IS NULL ORDER BY id')) {
    const status = present('contract', c).status;
    if (status !== 'ended') add(contractSeries(c));
  }
  for (const { unit } of all('SELECT DISTINCT unit FROM tax_notice WHERE archived_at IS NULL ORDER BY unit')) add(taxSeries(unit));
  return out;
}

module.exports = { allSeries };
