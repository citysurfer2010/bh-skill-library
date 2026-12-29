'use strict';
/**
 * A notice as recorded in one step (lib/notice.js): what was entered, which cases belong to it and how far it got, so that a
 * second attempt goes on where the first one failed. At most one that was not taken back per tenancy.
 */
module.exports = `
CREATE TABLE IF NOT EXISTS notice (id INTEGER PRIMARY KEY AUTOINCREMENT, agreement INTEGER NOT NULL REFERENCES "agreement"(id), letter_on TEXT, document_ref TEXT,
  language TEXT NOT NULL DEFAULT 'de', previous_end_on TEXT, progress TEXT NOT NULL DEFAULT '{}', created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  withdrawn_at TEXT, withdrawn_by TEXT, withdraw_reason TEXT);
CREATE UNIQUE INDEX IF NOT EXISTS ux_notice_active ON notice(agreement) WHERE withdrawn_at IS NULL;`;
