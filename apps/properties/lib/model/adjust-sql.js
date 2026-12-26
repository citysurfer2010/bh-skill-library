'use strict';
/** Rent adjustments (MA-…), their released letters (never changed), entered values with source, rules per town, settings per tenancy, actions. */
module.exports = `
CREATE TABLE IF NOT EXISTS adjust (id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, agreement INTEGER NOT NULL REFERENCES "agreement"(id),
  type TEXT NOT NULL CHECK (type IN ('index', 'comparable', 'modernization', 'advance', 'agreement')), term_kind TEXT NOT NULL, unit INTEGER,
  status TEXT NOT NULL CHECK (status IN ('proposed', 'checked', 'sent', 'delivered', 'consented', 'partly_consented', 'rejected', 'expired', 'effective', 'discarded')),
  old_cents INTEGER NOT NULL, new_cents INTEGER NOT NULL, positions TEXT, termination_answer TEXT, rest_closed_at TEXT, send_from TEXT, effective_on TEXT NOT NULL, origin TEXT NOT NULL, basis_key TEXT, calc TEXT NOT NULL,
  justification TEXT, document_ref TEXT, sent_on TEXT, received_on TEXT, consent_until TEXT, sue_until TEXT, consent_on TEXT, consented_cents INTEGER, discard_reason TEXT,
  shipment TEXT, term_number TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE UNIQUE INDEX IF NOT EXISTS ux_adjust_open ON adjust(agreement, term_kind, coalesce(unit, 0)) WHERE status NOT IN ('effective', 'discarded');
CREATE INDEX IF NOT EXISTS ix_adjust_basis ON adjust(agreement, basis_key);
CREATE TABLE IF NOT EXISTS adjust_letter (id INTEGER PRIMARY KEY AUTOINCREMENT, adjust INTEGER NOT NULL REFERENCES adjust(id), sha256 TEXT NOT NULL, content TEXT NOT NULL,
  fingerprint TEXT NOT NULL, released_by TEXT NOT NULL, released_at TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS adjust_letter_frozen BEFORE UPDATE ON adjust_letter BEGIN SELECT RAISE(ABORT, 'IMMUTABLE'); END;
CREATE TRIGGER IF NOT EXISTS adjust_letter_kept BEFORE DELETE ON adjust_letter BEGIN SELECT RAISE(ABORT, 'IMMUTABLE'); END;
CREATE TABLE IF NOT EXISTS adjust_value (id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL CHECK (kind IN ('vpi', 'rent_table')), unit INTEGER, month TEXT, value_milli INTEGER, base_year INTEGER,
  per_sqm_cents INTEGER, field TEXT, edition TEXT, source TEXT NOT NULL, as_of TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS adjust_rule (id INTEGER PRIMARY KEY AUTOINCREMENT, rule TEXT NOT NULL CHECK (rule IN ('cap', 'rent_brake', 'rent_table')), place TEXT NOT NULL,
  value TEXT NOT NULL, valid_from TEXT NOT NULL DEFAULT '', valid_to TEXT NOT NULL DEFAULT '', source TEXT NOT NULL CHECK (source <> ''), checked_on TEXT NOT NULL, uncertain INTEGER NOT NULL DEFAULT 0,
  qualified INTEGER NOT NULL DEFAULT 0, archived_at TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS adjust_setting (agreement INTEGER PRIMARY KEY, index_base_month TEXT, increase_agreed TEXT, updated_by TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS adjust_action (key TEXT PRIMARY KEY, case_ref TEXT NOT NULL, created_at TEXT NOT NULL);`;
