'use strict';
/**
 * Tables of the tenant accounts (BUSINESS_LOGIC „Mieterkonten“). Claims, credits and payments are written once and only countered:
 * an item by a reversal row, a payment or booking by being cancelled, an assignment by being released. How money settles claims is
 * never stored (lib/ledger-allocate.js computes it).
 */
const { trigger } = require('./append-only');

const AGREEMENT = 'agreement INTEGER NOT NULL REFERENCES "agreement"(id)';
const DAY = "GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'";
const MONTH = "GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'";
const BY = 'created_by TEXT NOT NULL, created_at TEXT NOT NULL';

const TABLES = `
CREATE TABLE IF NOT EXISTS ledger_account (agreement INTEGER PRIMARY KEY REFERENCES "agreement"(id), ledger_from TEXT CHECK (ledger_from ${MONTH}), opening_cents INTEGER NOT NULL DEFAULT 0,
  opening_note TEXT, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS ledger_booking (id INTEGER PRIMARY KEY AUTOINCREMENT, ${AGREEMENT}, type TEXT NOT NULL, booked_on TEXT NOT NULL CHECK (booked_on ${DAY}), due_on TEXT,
  amount_cents INTEGER, text TEXT, reason TEXT, document_ref TEXT, case_ref TEXT, data TEXT NOT NULL DEFAULT '{}', ref_key TEXT, external_key TEXT, ${BY},
  cancelled_at TEXT, cancelled_by TEXT, cancel_reason TEXT);
CREATE TABLE IF NOT EXISTS ledger_item (id INTEGER PRIMARY KEY AUTOINCREMENT, ${AGREEMENT}, class TEXT NOT NULL CHECK (class IN ('claim', 'credit', 'opening')), kind TEXT NOT NULL,
  unit INTEGER, month TEXT NOT NULL CHECK (month ${MONTH}), date TEXT NOT NULL CHECK (date ${DAY}), due_on TEXT NOT NULL CHECK (due_on ${DAY}), amount_cents INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('monthly', 'statement', 'manual', 'opening')), text TEXT NOT NULL, share_days INTEGER, month_days INTEGER, term_refs TEXT, statement INTEGER,
  booking INTEGER REFERENCES ledger_booking(id), slot TEXT, parent_slot TEXT, year INTEGER, reverses INTEGER REFERENCES ledger_item(id), reason TEXT, ${BY});
CREATE TABLE IF NOT EXISTS ledger_payment (id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL CHECK (source IN ('bank', 'manual')), finance_id TEXT, account INTEGER,
  booked_on TEXT NOT NULL CHECK (booked_on ${DAY}), amount_cents INTEGER NOT NULL CHECK (amount_cents <> 0), fee_cents INTEGER NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  method TEXT NOT NULL CHECK (method IN ('bank', 'platform', 'cash', 'transfer')), counterparty TEXT, iban TEXT, text TEXT, document_ref TEXT, external_key TEXT, ${BY},
  cancelled_at TEXT, cancelled_by TEXT, cancel_reason TEXT);
CREATE TABLE IF NOT EXISTS ledger_share (id INTEGER PRIMARY KEY AUTOINCREMENT, payment INTEGER NOT NULL REFERENCES ledger_payment(id),
  target TEXT NOT NULL CHECK (target IN ('rent', 'deposit', 'not_rent', 'link', 'return')), agreement INTEGER REFERENCES "agreement"(id), amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  month TEXT, kind TEXT, year INTEGER, item_slot TEXT, linked INTEGER REFERENCES ledger_payment(id), reason TEXT, how TEXT NOT NULL, ${BY},
  released_at TEXT, released_by TEXT, release_reason TEXT, CHECK (target <> 'rent' OR agreement IS NOT NULL));
CREATE TABLE IF NOT EXISTS ledger_payer (id INTEGER PRIMARY KEY AUTOINCREMENT, ${AGREEMENT}, iban TEXT NOT NULL, name TEXT, ${BY}, removed_at TEXT, removed_by TEXT);
CREATE TABLE IF NOT EXISTS ledger_flag (id INTEGER PRIMARY KEY AUTOINCREMENT, ${AGREEMENT}, ref TEXT NOT NULL, flag TEXT NOT NULL CHECK (flag IN ('no_auto', 'no_overdue')),
  active INTEGER NOT NULL CHECK (active IN (0, 1)), until TEXT, reason TEXT NOT NULL, ${BY});
CREATE TABLE IF NOT EXISTS ledger_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS ix_ledger_item_agreement ON ledger_item(agreement);
CREATE INDEX IF NOT EXISTS ix_ledger_share_payment ON ledger_share(payment);
CREATE INDEX IF NOT EXISTS ix_ledger_share_agreement ON ledger_share(agreement);
CREATE UNIQUE INDEX IF NOT EXISTS ux_ledger_item_reverses ON ledger_item(reverses) WHERE reverses IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_ledger_payment_finance ON ledger_payment(finance_id) WHERE finance_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_ledger_payment_external ON ledger_payment(created_by, external_key) WHERE external_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_ledger_booking_external ON ledger_booking(created_by, external_key) WHERE external_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_ledger_booking_ref ON ledger_booking(ref_key) WHERE ref_key IS NOT NULL AND cancelled_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_ledger_payer ON ledger_payer(agreement, iban) WHERE removed_at IS NULL;`;

/** Nothing but the named columns ever changes, and only once (while `open` holds); nothing is deleted or replaced. */
function frozen(table, columns, changeable = [], open = '') {
  const fixed = columns.filter((c) => !changeable.includes(c)).map((c) => `NEW."${c}" IS NOT OLD."${c}"`).join(' OR ');
  return [
    trigger(`${table}_frozen`, 'BEFORE UPDATE', table, open ? `NOT (${open}) OR ${fixed}` : '', 'LEDGER_FROZEN'),
    trigger(`${table}_kept`, 'BEFORE DELETE', table, '', 'LEDGER_FROZEN'),
    trigger(`${table}_no_replace`, 'BEFORE INSERT', table, `EXISTS (SELECT 1 FROM ${table} o WHERE o.id = NEW.id)`, 'LEDGER_FROZEN'),
  ].join('\n');
}

const by = ['created_by', 'created_at'];
const cancel = ['cancelled_at', 'cancelled_by', 'cancel_reason'];
const live = 'NOT EXISTS (SELECT 1 FROM ledger_item r WHERE r.reverses = i.id)';

const GUARDS = [
  frozen('ledger_item', ['id', 'agreement', 'class', 'kind', 'unit', 'month', 'date', 'due_on', 'amount_cents', 'source', 'text', 'share_days', 'month_days', 'term_refs', 'statement', 'booking', 'slot', 'parent_slot', 'year', 'reverses', 'reason', ...by]),
  frozen('ledger_booking', ['id', 'agreement', 'type', 'booked_on', 'due_on', 'amount_cents', 'text', 'reason', 'document_ref', 'case_ref', 'data', 'ref_key', 'external_key', ...by, ...cancel], cancel, 'OLD.cancelled_at IS NULL'),
  frozen('ledger_payment', ['id', 'source', 'finance_id', 'account', 'booked_on', 'amount_cents', 'fee_cents', 'method', 'counterparty', 'iban', 'text', 'document_ref', 'external_key', ...by, ...cancel], cancel, "OLD.cancelled_at IS NULL AND OLD.source = 'manual'"),
  frozen('ledger_share', ['id', 'payment', 'target', 'agreement', 'amount_cents', 'month', 'kind', 'year', 'item_slot', 'linked', 'reason', 'how', ...by, 'released_at', 'released_by', 'release_reason'], ['released_at', 'released_by', 'release_reason'], 'OLD.released_at IS NULL'),
  frozen('ledger_payer', ['id', 'agreement', 'iban', 'name', ...by, 'removed_at', 'removed_by'], ['removed_at', 'removed_by'], 'OLD.removed_at IS NULL'),
  frozen('ledger_flag', ['id', 'agreement', 'ref', 'flag', 'active', 'until', 'reason', ...by]),
  // one live row per slot: a second run, also a parallel one, can never book the same month twice
  trigger('ledger_item_slot_once', 'AFTER INSERT', 'ledger_item', `NEW.reverses IS NULL AND NEW.slot IS NOT NULL AND (SELECT count(*) FROM ledger_item i WHERE i.slot = NEW.slot AND i.reverses IS NULL AND ${live}) > 1`, 'LEDGER_TWICE'),
  trigger('ledger_item_reversal', 'AFTER INSERT', 'ledger_item', `NEW.reverses IS NOT NULL AND NOT EXISTS (SELECT 1 FROM ledger_item o WHERE o.id = NEW.reverses AND o.reverses IS NULL AND o.agreement = NEW.agreement AND o.amount_cents = -NEW.amount_cents)`, 'LEDGER_REVERSAL'),
  trigger('ledger_share_sum', 'AFTER INSERT', 'ledger_share', `(SELECT sum(amount_cents) FROM ledger_share WHERE payment = NEW.payment AND released_at IS NULL) > (SELECT abs(amount_cents) FROM ledger_payment WHERE id = NEW.payment)
    OR (SELECT cancelled_at FROM ledger_payment WHERE id = NEW.payment) IS NOT NULL`, 'LEDGER_SHARE'),
].join('\n');

module.exports = `${TABLES}\n${GUARDS}`;
