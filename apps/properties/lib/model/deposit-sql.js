'use strict';
/**
 * The ledger of the deposits and the locks around it: no balance below zero (also in the order of the booking dates),
 * counter bookings only, offsets within a determined claim, nothing replaced, nothing booked on what is archived.
 */
const { deposit_movement: MOVEMENT, deposit_settlement: SETTLEMENT } = require('./objects-deposit');
const { appendOnly, trigger, sameRow } = require('./append-only');

const signed = 'CASE WHEN reverses IS NULL THEN amount_cents ELSE -amount_cents END';
/** One row per side of a movement; the account is empty for guarantees and for money of which the account is not known. */
const LEDGER = `CREATE VIEW IF NOT EXISTS deposit_ledger AS
  SELECT id AS movement, deposit, claim, to_account AS account, ${signed} AS amount FROM deposit_movement WHERE kind IN ('payment', 'interest', 'transfer', 'guarantee_in')
  UNION ALL SELECT id, deposit, claim, from_account, -(${signed}) FROM deposit_movement WHERE kind IN ('offset', 'refund', 'transfer', 'guarantee_out', 'guarantee_call');`;
/** The ledger without reversed pairs: what happened, by the date it happened. */
const EFFECTIVE = `CREATE VIEW IF NOT EXISTS deposit_effective AS
  SELECT l.*, m.booked_on, m.kind FROM deposit_ledger l JOIN deposit_movement m ON m.id = l.movement
  WHERE m.reverses IS NULL AND NOT EXISTS (SELECT 1 FROM deposit_movement c WHERE c.reverses = m.id);`;

const inserted = (name, condition, message) => trigger(name, 'AFTER INSERT', 'deposit_movement', condition, message);
const both = (name, table, condition, message) => ['INSERT', 'UPDATE'].map((op) => trigger(`${name}_${op.toLowerCase()}`, `AFTER ${op}`, table, condition, message)).join('\n');

const used = (claim) => `(SELECT coalesce(-sum(amount), 0) FROM deposit_ledger WHERE claim = ${claim})`;

const noReplace = (table) => [
  trigger(`${table}_no_replace`, 'BEFORE INSERT', table, `EXISTS (SELECT 1 FROM ${table} o WHERE o.id = NEW.id OR ${sameRow('o')})`, 'IMMUTABLE'),
  trigger(`${table}_no_replace_update`, 'BEFORE UPDATE', table, `NEW.id <> OLD.id OR EXISTS (SELECT 1 FROM ${table} o WHERE o.id <> OLD.id AND (${sameRow('o')}))`, 'IMMUTABLE'),
].join('\n');

const AMOUNTS = Object.entries(SETTLEMENT.fields).filter(([, d]) => d.server).map(([name]) => name);
const SETTLEMENT_SQL = [
  appendOnly('deposit_settlement', SETTLEMENT),
  trigger('deposit_settlement_on_archived', 'AFTER INSERT', 'deposit_settlement', `EXISTS (SELECT 1 FROM deposit d JOIN agreement a ON a.id = d.agreement
    WHERE d.id = NEW.deposit AND (d.archived_at IS NOT NULL OR a.archived_at IS NOT NULL))`, 'ARCHIVED'),
  trigger('deposit_settlement_reversal', 'AFTER INSERT', 'deposit_settlement', `NEW.reverses IS NOT NULL AND NOT EXISTS (SELECT 1 FROM deposit_settlement o
    WHERE o.id = NEW.reverses AND o.reverses IS NULL AND o.deposit = NEW.deposit AND ${AMOUNTS.map((c) => `o.${c} IS NEW.${c}`).join(' AND ')})`, 'REVERSAL'),
].join('\n');

const holds = (where) => `EXISTS (SELECT 1 FROM deposit_ledger l JOIN deposit d ON d.id = l.deposit WHERE ${where} GROUP BY d.id, l.account HAVING sum(l.amount) <> 0)`;

const DEPOSIT_SQL = [
  LEDGER, EFFECTIVE,
  inserted('deposit_never_negative', 'EXISTS (SELECT 1 FROM deposit_ledger WHERE deposit = NEW.deposit GROUP BY account HAVING sum(amount) < 0)', 'NEGATIVE'),
  inserted('deposit_timeline', `EXISTS (SELECT 1 FROM deposit_effective a WHERE a.deposit = NEW.deposit
    AND (SELECT sum(b.amount) FROM deposit_effective b WHERE b.deposit = a.deposit AND b.account IS a.account AND b.booked_on <= a.booked_on) < 0)`, 'TIMELINE'),
  // two hours ahead of UTC is never behind the day in Berlin; the app checks the exact day
  inserted('deposit_future', "NEW.booked_on > date('now', '+2 hours')", 'FUTURE'),
  inserted('deposit_on_archived', `EXISTS (SELECT 1 FROM deposit d JOIN agreement a ON a.id = d.agreement WHERE d.id = NEW.deposit AND (d.archived_at IS NOT NULL OR a.archived_at IS NOT NULL))
    OR EXISTS (SELECT 1 FROM bank_account WHERE id IN (NEW.from_account, NEW.to_account) AND archived_at IS NOT NULL)
    OR EXISTS (SELECT 1 FROM deposit_claim WHERE id = NEW.claim AND archived_at IS NOT NULL)`, 'ARCHIVED'),
  inserted('deposit_movement_kind', "(NEW.kind IN ('guarantee_in', 'guarantee_out', 'guarantee_call')) <> ((SELECT kind FROM deposit WHERE id = NEW.deposit) = 'guarantee')", 'MOVEMENT_KIND'),
  inserted('deposit_offset', `NEW.kind IN ('offset', 'guarantee_call') AND NEW.reverses IS NULL AND NOT EXISTS (SELECT 1 FROM deposit_claim c WHERE c.id = NEW.claim AND c.deposit = NEW.deposit
    AND c.status = 'determined' AND c.archived_at IS NULL AND ${used('c.id')} <= c.amount_cents)`, 'OFFSET'),
  inserted('deposit_reversal', `NEW.reverses IS NOT NULL AND NOT EXISTS (SELECT 1 FROM deposit_movement o WHERE o.id = NEW.reverses AND o.reverses IS NULL AND o.deposit = NEW.deposit
    AND o.kind = NEW.kind AND o.booked_on <= NEW.booked_on AND o.amount_cents = NEW.amount_cents AND o.from_account IS NEW.from_account AND o.to_account IS NEW.to_account AND o.claim IS NEW.claim)`, 'REVERSAL'),
  appendOnly('deposit_movement', MOVEMENT),
  noReplace('deposit'), noReplace('deposit_claim'),
  both('deposit_archived_empty', 'deposit', `NEW.archived_at IS NOT NULL AND ${holds('d.id = NEW.id')}`, 'BALANCE'),
  both('agreement_archived_empty', 'agreement', `NEW.archived_at IS NOT NULL AND ${holds('d.agreement = NEW.id')}`, 'BALANCE'),
  trigger('deposit_claim_used', 'AFTER UPDATE', 'deposit_claim', `${used('NEW.id')} > 0 AND (NEW.status <> 'determined' OR NEW.amount_cents < ${used('NEW.id')} OR NEW.deposit <> OLD.deposit OR NEW.archived_at IS NOT NULL)`, 'CLAIM_USED'),
  trigger('deposit_fixed', 'AFTER UPDATE', 'deposit', '(NEW.kind <> OLD.kind OR NEW.agreement <> OLD.agreement) AND EXISTS (SELECT 1 FROM deposit_movement WHERE deposit = NEW.id)', 'DEPOSIT_FIXED'),
  both('deposit_not_agreed', 'deposit', 'NEW.archived_at IS NULL AND (SELECT no_deposit FROM agreement WHERE id = NEW.agreement) = 1', 'NO_DEPOSIT'),
  both('agreement_without_deposit', 'agreement', 'NEW.archived_at IS NULL AND NEW.no_deposit = 1 AND EXISTS (SELECT 1 FROM deposit WHERE agreement = NEW.id AND archived_at IS NULL)', 'NO_DEPOSIT'),
  SETTLEMENT_SQL,
].join('\n');

module.exports = { DEPOSIT_SQL };
