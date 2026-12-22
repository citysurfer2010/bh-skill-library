'use strict';
/** One deposit with its movements and claims, and the deposits as a related list of agreement, unit and account. */
const { all, one } = require('./db');
const { resolve } = require('./values');
const { present } = require('./present');
const events = require('./events');

const marks = (ids) => ids.map(() => '?').join(', ') || 'NULL';
const depositsOf = (agreementIds) => all(`SELECT * FROM deposit WHERE agreement IN (${marks(agreementIds)}) AND archived_at IS NULL ORDER BY id`, ...agreementIds);

/** Deposits lying on an account or meant to, and the sum that lies there. */
function onAccount(accountId, number) {
  const rows = all(`SELECT * FROM deposit d WHERE archived_at IS NULL AND (bank_account = ? OR EXISTS (SELECT 1 FROM deposit_ledger l WHERE l.deposit = d.id AND l.account = ?
    GROUP BY l.account HAVING sum(l.amount) <> 0)) ORDER BY id`, accountId, accountId);
  const deposits = rows.map((d) => present('deposit', d));
  return { rows, deposits, deposit_balance_cents: deposits.flatMap((d) => d.balances).filter((b) => b.account === number).reduce((s, b) => s + b.balance_cents, 0) };
}

function depositDossier(ref) {
  const d = resolve('deposit', ref);
  const trail = [['deposit', d.id]];
  const keep = (key, list) => list.map((r) => { trail.push([key, r.id]); return present(key, r); });
  const a = one('SELECT * FROM agreement WHERE id = ?', d.agreement);
  const movements = all('SELECT * FROM deposit_movement WHERE deposit = ? ORDER BY booked_on DESC, id DESC', d.id);
  const accountIds = [...new Set([d.bank_account, ...movements.flatMap((m) => [m.from_account, m.to_account])].filter(Boolean))];
  const unitRows = all(`SELECT u.* FROM unit u JOIN agreement_unit au ON au.unit = u.id WHERE au.agreement = ? AND au.archived_at IS NULL ORDER BY au.id`, a.id);
  return {
    record: present('deposit', d), agreement: present('agreement', a), units: unitRows.map((u) => present('unit', u)),
    parties: all('SELECT * FROM agreement_party WHERE agreement = ? AND archived_at IS NULL ORDER BY id', a.id).map((p) => present('agreement_party', p)),
    movements: keep('deposit_movement', movements), claims: keep('deposit_claim', all('SELECT * FROM deposit_claim WHERE deposit = ? AND archived_at IS NULL ORDER BY id', d.id)),
    settlements: keep('deposit_settlement', all('SELECT * FROM deposit_settlement WHERE deposit = ? ORDER BY id DESC', d.id)),
    accounts: all(`SELECT * FROM bank_account WHERE id IN (${marks(accountIds)})`, ...accountIds).map((b) => present('bank_account', b)),
    events: events.list(trail),
  };
}

module.exports = { depositDossier, depositsOf, onAccount };
