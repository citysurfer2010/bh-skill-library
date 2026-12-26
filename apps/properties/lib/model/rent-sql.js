'use strict';
/**
 * Rent step reminders: the switch (settings), one row per mailed position (term, start, amount: the key that makes it once, also
 * across restarts and parallel runs) one per action made in BH Vorgänge,
 * failed attempts and what a person confirmed.
 */
module.exports = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rent_notice (term INTEGER NOT NULL, valid_from TEXT NOT NULL, amount_cents INTEGER NOT NULL, agreement INTEGER NOT NULL,
  kind TEXT NOT NULL, unit INTEGER, state TEXT NOT NULL CHECK (state IN ('sending', 'sent', 'failed', 'unclear', 'discarded')),
  total_cents INTEGER, iban TEXT NOT NULL DEFAULT '', shipment TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', claimed_at TEXT NOT NULL, sent_at TEXT, PRIMARY KEY (term, valid_from, amount_cents));
CREATE TABLE IF NOT EXISTS rent_action (agreement INTEGER NOT NULL, valid_from TEXT NOT NULL, code TEXT NOT NULL, case_ref TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (agreement, valid_from, code));
CREATE TABLE IF NOT EXISTS rent_attempt (agreement INTEGER NOT NULL, valid_from TEXT NOT NULL, first_day TEXT NOT NULL, last_day TEXT NOT NULL, note TEXT NOT NULL,
  PRIMARY KEY (agreement, valid_from));
CREATE TABLE IF NOT EXISTS rent_confirm (agreement INTEGER NOT NULL, valid_from TEXT NOT NULL, fingerprint TEXT NOT NULL, confirmed_by TEXT NOT NULL, confirmed_at TEXT NOT NULL,
  PRIMARY KEY (agreement, valid_from, fingerprint));`;
