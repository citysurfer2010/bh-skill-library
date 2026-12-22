'use strict';
/** The list of the deposits with its views and the totals of what a view shows, also per account. */
const { all, one } = require('./db');
const { present } = require('./present');
const { dayOf, unitsOf, tenantsOn } = require('./computed');

function row(d) {
  const record = present('deposit', d);
  const a = one('SELECT * FROM agreement WHERE id = ?', d.agreement);
  const units = unitsOf(a, dayOf(a));
  const tenants = tenantsOn(a.id, dayOf(a));
  // where most of it lies, else where it is meant to lie
  const where = [...record.balances].sort((x, y) => y.balance_cents - x.balance_cents)[0];
  const planned = d.bank_account ? one('SELECT number, label FROM bank_account WHERE id = ?', d.bank_account) : null;
  return { number: d.number, agreement: a.number, tenants, units: units.map((u) => ({ number: u.number, unit_no: u.unit_no })), units_text: units.map((u) => u.unit_no).join(', '),
    kind: d.kind, kind_label: record.labels.kind, target_cents: d.target_cents, received_cents: record.received_cents, difference_cents: record.missing_cents, balance_cents: record.balance_cents,
    balances: record.balances, account: where ? where.account : planned?.number || null, account_label: where ? where.label : planned?.label || null,
    reserved_cents: record.reserved_cents, payable_cents: record.payable_cents, back_claim_cents: record.back_claim_cents, withheld: record.reserved_cents > 0,
    refill_cents: record.refill_cents, to_return: record.to_return,
    status: record.status, status_label: record.status_label, notices: record.notices };
}

/** Target and received count at the account of the row, the balance at the accounts the money lies on; guarantees are no money and add up apart. */
function summary(rows) {
  const total = (list, key) => list.reduce((s, r) => s + r[key], 0);
  const accounts = new Map();
  const at = (account, label) => {
    if (!accounts.has(account)) accounts.set(account, { account, label: label || 'Ohne Konto', target_cents: 0, received_cents: 0, balance_cents: 0 });
    return accounts.get(account);
  };
  for (const r of rows) {
    const own = at(r.account, r.account_label);
    own.target_cents += r.target_cents; own.received_cents += r.received_cents;
    for (const b of r.balances) at(b.account, b.label).balance_cents += b.balance_cents;
  }
  return { target_cents: total(rows, 'target_cents'), received_cents: total(rows, 'received_cents'), balance_cents: total(rows.filter((r) => r.kind !== 'guarantee'), 'balance_cents'),
    guarantee_cents: total(rows.filter((r) => r.kind === 'guarantee'), 'balance_cents'), by_account: [...accounts.values()] };
}

const is = (status) => (r) => r.status === status;
const deposits = {
  views: [['all', 'Alle', () => true], ['open', 'Soll nicht erreicht', (r) => r.status !== 'settled' && (r.difference_cents > 0 || r.refill_cents > 0 || r.notices.some((n) => n.code === 'target_missing'))], ['complete', 'Vollständig', is('complete')],
    ['settling', 'In Abrechnung', is('settling')], ['withheld', 'Mit Einbehalt', (r) => r.withheld], ['wrong_account', 'Falsches Konto', (r) => r.notices.some((n) => n.code === 'wrong_account')],
    ['settled', 'Abgerechnet', is('settled')]],
  load: () => ({ rows: all('SELECT * FROM deposit WHERE archived_at IS NULL ORDER BY id DESC').map(row) }),
  summary,
  text: (r) => [r.number, r.agreement, r.tenants, r.units_text, r.account_label].join(' '),
};

module.exports = { deposits };
