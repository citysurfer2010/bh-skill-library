'use strict';
/** Lists of units, contracts and accounts: views as [key, label, test], the first one is the default. */
const { all, one } = require('./db');
const { present } = require('./present');
const { today, addDays } = require('./dates');
const { unitRows, unitText } = require('./overview');

const units = {
  views: [['all', 'Alle', () => true], ['rented', 'Vermietet', (r) => r.usage === 'rented'], ['vacant', 'Leerstand', (r) => r.usage === 'vacant'], ['own_use', 'Eigennutzung', (r) => r.usage === 'own_use'],
    ['parking', 'Stellplätze', (r) => r.kind === 'parking'], ['gaps', 'Mit Lücken', (r) => r.gaps.length > 0]],
  load: () => ({ rows: unitRows() }),
  text: unitText,
};

/** The one place a contract hangs on. */
function placeOf(c) {
  const level = ['unit', 'building', 'property'].find((k) => c[k]);
  const row = one(`SELECT * FROM "${level}" WHERE number = ?`, c[level]);
  const title = c.labels[level];
  const b = level === 'unit' ? one('SELECT * FROM building WHERE id = ?', row.building) : null;
  return { level, number: c[level], title: b ? `${b.street} ${b.house_no || ''}`.trim() + `, ${title}` : title };
}

const live = (r) => r.status !== 'ended';
function contractRow(c, on) {
  const record = present('contract', c);
  const account = record.pay_account ? present('bank_account', one('SELECT * FROM bank_account WHERE number = ?', record.pay_account)) : null;
  const soon = !!record.next_cancel && record.next_cancel.cancel_by <= addDays(on, 90);
  return { ...record, place: placeOf(record), type_label: record.labels.type, provider: record.provider_label || record.provider_ref, interval_label: record.labels.interval || null,
    payment_method_label: record.labels.payment_method || null, pay_account_iban_short: account?.iban_short || null,
    cancel_soon: record.status !== 'ended' && soon,
    check_due: record.status !== 'ended' && !!record.next_check_on && record.next_check_on <= addDays(on, 60) };
}

const contracts = {
  views: [['running', 'Laufend', (r) => r.status === 'running' || r.status === 'terminated'], ['cancel_soon', 'Kündigung in 90 Tagen', (r) => r.cancel_soon], ['check_due', 'Wartung fällig', (r) => r.check_due], ['check_unknown', 'Wartung unbekannt', (r) => live(r) && r.next_check_label === 'Unbekannt'],
    ['direct_debit', 'Lastschrift', (r) => live(r) && r.payment_method === 'direct_debit'], ['transfer', 'Überweisung/Dauerauftrag', (r) => live(r) && ['transfer', 'standing_order'].includes(r.payment_method)],
    ['ended', 'Beendet', (r) => r.status === 'ended'], ['all', 'Alle', () => true]],
  load: () => ({ rows: all('SELECT * FROM contract WHERE archived_at IS NULL ORDER BY title, id').map((c) => contractRow(c, today())) }),
  text: (r) => [r.number, r.title, r.provider, r.type_label, r.contract_no, r.customer_no, r.object_no, r.place.title].join(' '),
};

function accountRow(a, on) {
  const assigned = all('SELECT * FROM account_assignment WHERE bank_account = ? AND archived_at IS NULL AND (valid_from IS NULL OR valid_from <= ?) AND (valid_to IS NULL OR valid_to >= ?)', a.id, on, on);
  const targets = new Set(assigned.map((z) => ['property', 'building', 'unit', 'agreement'].map((k) => z[k] && `${k}:${z[k]}`).find(Boolean)));
  const purposes = [...new Set(assigned.map((z) => z.purpose))];
  return { ...present('bank_account', a), expired: !!a.valid_to && a.valid_to < on, purposes, purpose_labels: purposes.map((p) => one('SELECT label FROM account_purposes WHERE key = ?', p).label), object_count: targets.size };
}

// an expired account is never the current one for anything
const used = (purpose, kind) => (r) => !r.expired && (r.purposes.includes(purpose) || (!!kind && r.kind === kind));
const accounts = {
  views: [['all', 'Alle', () => true], ['rent', 'Mieteingang', used('rent')], ['deposit', 'Kaution', used('deposit', 'deposit')], ['weg', 'WEG-Konten', (r) => r.kind === 'weg'], ['ended', 'Beendet', (r) => r.expired]],
  load: () => ({ rows: all('SELECT * FROM bank_account WHERE archived_at IS NULL ORDER BY label, id').map((a) => accountRow(a, today())) }),
  text: (r) => [r.number, r.label, r.holder, r.iban, r.iban.replace(/ /g, ''), r.bank_name, ...r.purpose_labels].join(' '),
};

module.exports = { units, contracts, accounts };
