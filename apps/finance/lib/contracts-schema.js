'use strict';
/** Tables of the contracts (21.12.2026), kept out of db.js (size). Called from db.migrate. */
function migrate(conn) {
  conn.exec(`
    CREATE TABLE IF NOT EXISTS contracts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, number TEXT UNIQUE, title TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'other',
      partner TEXT NOT NULL DEFAULT '', partner_name TEXT NOT NULL DEFAULT '', partner_terms TEXT NOT NULL DEFAULT '',
      contract_no TEXT NOT NULL DEFAULT '', person TEXT NOT NULL DEFAULT '', unit_key TEXT REFERENCES estate_units(unit_key) ON DELETE SET NULL,
      amount_cents INTEGER, interval TEXT NOT NULL DEFAULT 'monthly', start_on TEXT, end_on TEXT, notice TEXT NOT NULL DEFAULT '', cancel_by TEXT,
      status TEXT NOT NULL DEFAULT 'active', account TEXT NOT NULL DEFAULT '', drive_url TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    -- Suggestions (26.12.11): dismissed ones never show again; findings read from tax returns are cached so the LLM runs once per file.
    CREATE TABLE IF NOT EXISTS contract_suggestions_dismissed (key TEXT PRIMARY KEY, dismissed_by TEXT NOT NULL, dismissed_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS contract_tax_findings (
      year INTEGER NOT NULL, partner TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'other', yearly_cents INTEGER, contract_no TEXT NOT NULL DEFAULT '', found_at TEXT NOT NULL,
      PRIMARY KEY (year, partner)
    );`);
  const has = (t, c) => conn.prepare(`PRAGMA table_info(${t})`).all().some((x) => x.name === c);
  if (!has('transactions', 'contract_id')) {
    conn.exec('ALTER TABLE transactions ADD COLUMN contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL');
    conn.exec('CREATE INDEX IF NOT EXISTS idx_tx_contract ON transactions(contract_id) WHERE contract_id IS NOT NULL');
  }
  if (!has('payments', 'contract_id')) conn.exec('ALTER TABLE payments ADD COLUMN contract_id INTEGER REFERENCES contracts(id) ON DELETE SET NULL');
}
module.exports = { migrate };
