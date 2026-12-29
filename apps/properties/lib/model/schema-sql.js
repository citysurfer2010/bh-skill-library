'use strict';
/** Tables, constraints, indexes and guards, generated from the object definitions so that every field is written down once. */
const { OBJECTS, referencesTo } = require('./index');
const { DEPOSIT_SQL } = require('./deposit-sql');
const { METER_SQL } = require('./meter-sql');
const { LETTER_SQL } = require('../letter-store');
const LEDGER_SQL = require('./ledger-sql');
const NOTICE_SQL = require('./notice-sql');

const SQL = { text: 'TEXT', int: 'INTEGER', real: 'REAL', cents: 'INTEGER', date: 'TEXT', bool: 'INTEGER', enum: 'TEXT', ref: 'INTEGER', master: 'TEXT', contact: 'TEXT', iban: 'TEXT', doc: 'TEXT', bic: 'TEXT' };
const DAY = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]';

function column(name, d) {
  const out = [`"${name}" ${SQL[d.type]}`];
  // nullable: asked for on every entry, but rows from before the field may not know it
  if (d.required && !d.nullable) out.push('NOT NULL');
  if (d.sqlDefault !== undefined) out.push(`DEFAULT ${d.sqlDefault}`);
  if (d.type === 'ref') out.push(`REFERENCES "${d.ref}"(id)`);
  if (d.type === 'master') out.push(`REFERENCES ${d.master}(key)`);
  if (d.type === 'date') out.push(`CHECK ("${name}" GLOB '${DAY}')`);
  if (d.type === 'bool') out.push(`CHECK ("${name}" IN (0, 1))`);
  if (d.type === 'contact') out.push(`CHECK ("${name}" GLOB 'C[0-9][0-9][0-9][0-9][0-9][0-9]')`);
  if (d.type === 'enum') out.push(`CHECK ("${name}" IN (${Object.keys(d.values).map((v) => `'${v}'`).join(', ')}))`);
  if (d.type === 'cents' && !d.signed) out.push(`CHECK ("${name}" >= 0)`);
  if (d.type === 'bic') out.push(`CHECK (length("${name}") IN (8, 11) AND "${name}" NOT GLOB '*[^A-Z0-9]*' AND substr("${name}", 1, 6) NOT GLOB '*[^A-Z]*')`);
  if (d.check) out.push(`CHECK (${d.check})`);
  return out.join(' ');
}

function tableSql(o, name = o.key) {
  const lines = ['id INTEGER PRIMARY KEY AUTOINCREMENT', 'number TEXT UNIQUE', 'external_key TEXT',
    ...Object.entries(o.fields).map(([n, d]) => column(n, d)),
    'archived_at TEXT', 'created_by TEXT NOT NULL', 'created_at TEXT NOT NULL', 'updated_by TEXT NOT NULL', 'updated_at TEXT NOT NULL', 'version INTEGER NOT NULL DEFAULT 1'];
  if (o.exactlyOne) lines.push(`CHECK (${o.exactlyOne.map((n) => `("${n}" IS NOT NULL)`).join(' + ')} = 1)`);
  if (o.fields.valid_from && !o.fields.valid_to.check) lines.push('CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)');
  if (o.fields.period_from) lines.push('CHECK (period_to >= period_from)');
  if (o.fields.end_on && o.fields.start_on) lines.push('CHECK (end_on IS NULL OR start_on IS NULL OR end_on >= start_on)');
  return `CREATE TABLE IF NOT EXISTS "${name}" (${lines.join(', ')});`;
}

function table(o) {
  const sql = [tableSql(o),
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_${o.key}_external ON "${o.key}"(created_by, external_key) WHERE external_key IS NOT NULL;`];
  // Archived entries free their number; keys of another app stay taken (restore instead of a second entry).
  (o.unique || []).forEach((cols, i) => sql.push(`CREATE UNIQUE INDEX IF NOT EXISTS ux_${o.key}_${i} ON "${o.key}"(${cols.map((c) => `"${c}"`).join(', ')})${cols.every((c) => o.permanent?.includes(c)) ? '' : ' WHERE archived_at IS NULL'};`));
  for (const [n, d] of Object.entries(o.fields)) if (d.type === 'ref') sql.push(`CREATE INDEX IF NOT EXISTS ix_${o.key}_${n} ON "${o.key}"("${n}");`);
  return sql.join('\n');
}

/** A guard after insert and after update: the statement is rolled back when `when` holds. */
const guard = (name, on, when, message) => ['INSERT', 'UPDATE'].map((op) => `CREATE TRIGGER IF NOT EXISTS ${name}_${op.toLowerCase()} AFTER ${op} ON "${on}" WHEN ${when} BEGIN SELECT RAISE(ABORT, '${message}'); END;`).join('\n');

function noOverlap(o) {
  let same = o.noOverlap.map((k) => `o."${k}" IS NEW."${k}"`).join(' AND ');
  // drafts and resolved versions are two series
  if (o.pending) same += ` AND (o."${o.pending.field}" IS '${o.pending.value}') = (NEW."${o.pending.field}" IS '${o.pending.value}')`;
  return guard(`no_overlap_${o.key}`, o.key, `NEW.archived_at IS NULL AND EXISTS (SELECT 1 FROM "${o.key}" o WHERE o.id <> NEW.id AND o.archived_at IS NULL AND ${same}
    AND coalesce(o.valid_from, '0000-01-01') <= coalesce(NEW.valid_to, '9999-12-31') AND coalesce(NEW.valid_from, '0000-01-01') <= coalesce(o.valid_to, '9999-12-31'))`,
  `OVERLAP:${o.label}`);
}

const OCCUPANCY = `CREATE VIEW IF NOT EXISTS occupancy AS SELECT au.id AS au_id, a.id AS agreement_id, au.unit AS unit,
  max(coalesce(au.valid_from, a.start_on), a.start_on) AS from_d, min(coalesce(au.valid_to, '9999-12-31'), coalesce(a.end_on, '9999-12-31')) AS to_d
  FROM agreement_unit au JOIN agreement a ON a.id = au.agreement WHERE au.archived_at IS NULL AND a.archived_at IS NULL AND coalesce(a.draft, 0) = 0;`;
const clash = (column) => `EXISTS (SELECT 1 FROM occupancy x JOIN occupancy y ON y.unit = x.unit AND y.au_id <> x.au_id AND x.from_d <= y.to_d AND y.from_d <= x.to_d
  WHERE x.${column} = NEW.id AND x.from_d <= x.to_d AND y.from_d <= y.to_d)`;

const released = (id) => `(SELECT status FROM utility_statement WHERE id = ${id}) = 'released'`;
const DELIVERY = ['sent_on', 'sent_via', 'received_on', 'delivery_document_ref', 'delivery_note', 'dispatch_ref'];
const frozenColumns = () => ['id', 'number', 'external_key', 'archived_at', 'created_by', 'created_at', ...Object.keys(OBJECTS.utility_statement.fields).filter((n) => !DELIVERY.includes(n))];
const frozen = () => `
CREATE TRIGGER IF NOT EXISTS utility_statement_starts_as_draft BEFORE INSERT ON utility_statement WHEN NEW.status = 'released' BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;
-- what was released stays; only how and when it reached the tenant is noted later
CREATE TRIGGER IF NOT EXISTS utility_statement_frozen BEFORE UPDATE ON utility_statement WHEN OLD.status = 'released' AND (${frozenColumns().map((c) => `NEW."${c}" IS NOT OLD."${c}"`).join(' OR ')}) BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;
CREATE TRIGGER IF NOT EXISTS utility_statement_kept BEFORE DELETE ON utility_statement WHEN OLD.status = 'released' BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;
CREATE TRIGGER IF NOT EXISTS utility_line_insert BEFORE INSERT ON utility_line WHEN ${released('NEW.utility_statement')} BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;
CREATE TRIGGER IF NOT EXISTS utility_line_update BEFORE UPDATE ON utility_line WHEN ${released('OLD.utility_statement')} OR ${released('NEW.utility_statement')} BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;
CREATE TRIGGER IF NOT EXISTS utility_line_delete BEFORE DELETE ON utility_line WHEN ${released('OLD.utility_statement')} BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;
-- a row is never replaced: INSERT OR REPLACE would swap a stored state without an update
CREATE TRIGGER IF NOT EXISTS utility_statement_no_replace BEFORE INSERT ON utility_statement WHEN EXISTS (SELECT 1 FROM utility_statement s WHERE s.id = NEW.id OR s.number = NEW.number
  OR (NEW.archived_at IS NULL AND s.archived_at IS NULL AND (s.corrects = NEW.corrects OR (s.agreement = NEW.agreement AND s.period_from = NEW.period_from AND s.period_to = NEW.period_to AND s.revision = NEW.revision AND s.repairs_only = NEW.repairs_only))))
BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;
CREATE TRIGGER IF NOT EXISTS utility_line_no_replace BEFORE INSERT ON utility_line WHEN EXISTS (SELECT 1 FROM utility_line l WHERE l.id = NEW.id OR l.number = NEW.number) BEGIN SELECT RAISE(ABORT, 'FROZEN'); END;`;

const TAX_ONCE = guard('cost_item_no_tax', 'cost_item', "NEW.cost_type = 'property_tax'", 'TAX_TWICE');

const TERM_EARLY = [
  guard('term_after_start', 'term', 'NEW.archived_at IS NULL AND NEW.valid_from < (SELECT start_on FROM agreement WHERE id = NEW.agreement)', 'TERM_EARLY'),
  guard('agreement_before_terms', 'agreement', 'NEW.archived_at IS NULL AND EXISTS (SELECT 1 FROM term t WHERE t.agreement = NEW.id AND t.archived_at IS NULL AND t.valid_from < NEW.start_on)', 'TERM_EARLY'),
].join('\n');

/** A position for one unit (a parking space) names a unit of the agreement. */
const TERM_UNIT = guard('term_unit', 'term', `NEW.archived_at IS NULL AND NEW.unit IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM agreement_unit au WHERE au.agreement = NEW.agreement AND au.unit = NEW.unit AND au.archived_at IS NULL)`, 'TERM_UNIT');

/** A unit belongs to another one of the same building: never to itself and never in a chain. */
const BELONGS = guard('unit_belongs', 'unit', `NEW.archived_at IS NULL AND ((NEW.belongs_to IS NOT NULL AND (NEW.belongs_to = NEW.id
    OR (SELECT building FROM unit WHERE id = NEW.belongs_to) <> NEW.building OR (SELECT belongs_to FROM unit WHERE id = NEW.belongs_to) IS NOT NULL
    OR EXISTS (SELECT 1 FROM unit c WHERE c.belongs_to = NEW.id AND c.archived_at IS NULL)))
  OR EXISTS (SELECT 1 FROM unit c WHERE c.belongs_to = NEW.id AND c.archived_at IS NULL AND c.building <> NEW.building))`, 'BELONGS');

/** Owners of one place hold at most 100 % on any day (checked at every start of an ownership). */
const owners = (a) => `${a}.archived_at IS NULL AND ${a}.role = 'owner' AND ${a}.property IS NEW.property AND ${a}.building IS NEW.building AND ${a}.unit IS NEW.unit`;
const OWNER_SHARE = guard('owner_share', 'property_role', `NEW.archived_at IS NULL AND NEW.role = 'owner' AND EXISTS (SELECT 1 FROM property_role p WHERE ${owners('p')}
  AND (SELECT coalesce(sum(q.share_pct), 0) FROM property_role q WHERE ${owners('q')} AND coalesce(q.valid_from, '0000-01-01') <= coalesce(p.valid_from, '0000-01-01')
    AND coalesce(q.valid_to, '9999-12-31') >= coalesce(p.valid_from, '0000-01-01')) > 100.001)`, 'OWNER_SHARE');

/** A period is cancelled when its latest version is a storno: it no longer blocks other periods. */
const cancelled = (s) => `EXISTS (SELECT 1 FROM utility_statement c WHERE c.agreement = ${s}.agreement AND c.repairs_only = ${s}.repairs_only AND c.period_from = ${s}.period_from AND c.period_to = ${s}.period_to AND c.archived_at IS NULL AND c.cancel_reason IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM utility_statement d WHERE d.agreement = c.agreement AND d.repairs_only = c.repairs_only AND d.period_from = c.period_from AND d.period_to = c.period_to AND d.archived_at IS NULL AND d.revision > c.revision))`;

const STATEMENT_OVERLAP = guard('statement_overlap', 'utility_statement', `NEW.archived_at IS NULL AND NEW.cancel_reason IS NULL AND EXISTS (SELECT 1 FROM utility_statement s WHERE s.id <> NEW.id AND s.archived_at IS NULL
  AND s.agreement = NEW.agreement AND s.repairs_only = NEW.repairs_only AND s.period_from <= NEW.period_to AND NEW.period_from <= s.period_to AND NOT (s.period_from = NEW.period_from AND s.period_to = NEW.period_to) AND NOT ${cancelled('s')})`,
'OVERLAP:Nebenkostenabrechnung');

/**
 * An account in use keeps its IBAN: entries and payments point at it. End it and add the new one. The account of a WEG is also in
 * use without a reference: it is confirmed, or house money is paid to it (an order, a way of paying on the contract). Only before
 * that a typo can be put right; its kind and WEG are then fixed as well.
 */
const ibanHolds = () => {
  const used = referencesTo('bank_account').map(({ object, name }) => `EXISTS (SELECT 1 FROM "${object.key}" WHERE "${name}" = OLD.id)`);
  const houseMoney = `SELECT c.id FROM contract c JOIN unit u ON u.id = c.unit JOIN building b ON b.id = u.building WHERE c.subtype = 'house_money' AND c.archived_at IS NULL AND b.property = OLD.weg_property`;
  const paid = `OLD.kind = 'weg' AND (OLD.phone_confirmed_on IS NOT NULL OR EXISTS (${houseMoney} AND (c.payment_method IS NOT NULL OR c.pay_account IS NOT NULL))
    OR EXISTS (SELECT 1 FROM standing_order o WHERE o.archived_at IS NULL AND o.contract IN (${houseMoney}))
    OR EXISTS (SELECT 1 FROM standing_order_item i WHERE i.archived_at IS NULL AND i.contract IN (${houseMoney})))`;
  return { used: used.join(' OR '), paid };
};
const ibanKept = () => {
  const { used, paid } = ibanHolds();
  return `CREATE TRIGGER IF NOT EXISTS bank_account_iban_kept BEFORE UPDATE OF iban ON bank_account WHEN NEW.iban IS NOT OLD.iban AND (${used} OR (${paid})) BEGIN SELECT RAISE(ABORT, 'IBAN_USED'); END;
CREATE TRIGGER IF NOT EXISTS bank_account_weg_kept BEFORE UPDATE OF kind, weg_property, weg_purpose ON bank_account WHEN (NEW.kind IS NOT OLD.kind OR NEW.weg_property IS NOT OLD.weg_property OR NEW.weg_purpose IS NOT OLD.weg_purpose)
  AND ${paid} BEGIN SELECT RAISE(ABORT, 'IBAN_USED'); END;`;
};

const RENT_SQL = require('./rent-sql');
const ADJUST_SQL = require('./adjust-sql');

const EVENTS = `
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT NOT NULL, actor TEXT NOT NULL, via TEXT NOT NULL, object TEXT NOT NULL,
  record INTEGER NOT NULL, kind TEXT NOT NULL, field TEXT NOT NULL DEFAULT '', old_value TEXT NOT NULL DEFAULT '', new_value TEXT NOT NULL DEFAULT '');
CREATE INDEX IF NOT EXISTS ix_events_record ON events(object, record);
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events BEGIN SELECT RAISE(ABORT, 'Der Verlauf ist unveränderlich'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events BEGIN SELECT RAISE(ABORT, 'Der Verlauf ist unveränderlich'); END;
CREATE TABLE IF NOT EXISTS people (email TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, seen_at TEXT NOT NULL);`;

function schema() {
  const objects = Object.values(OBJECTS);
  return [
    ...['unit_kinds', 'contract_types', 'account_purposes', 'term_types'].map((t) => `CREATE TABLE IF NOT EXISTS ${t} (key TEXT PRIMARY KEY, label TEXT NOT NULL);`),
    'CREATE TABLE IF NOT EXISTS roles (key TEXT PRIMARY KEY, label TEXT NOT NULL, scope TEXT NOT NULL);',
    'CREATE TABLE IF NOT EXISTS cost_types (key TEXT PRIMARY KEY, label TEXT NOT NULL, betrkv_no INTEGER, allocatable INTEGER NOT NULL, heating INTEGER NOT NULL);',
    'CREATE TABLE IF NOT EXISTS degree_days (from_month INTEGER PRIMARY KEY, to_month INTEGER NOT NULL, permille INTEGER NOT NULL);',
    ...objects.map(table), OCCUPANCY,
    ...objects.filter((o) => o.noOverlap).map(noOverlap),
    guard('unit_taken', 'agreement_unit', clash('au_id'), 'OCCUPIED'), guard('unit_taken_dates', 'agreement', clash('agreement_id'), 'OCCUPIED'),
    frozen(), RENT_SQL, TAX_ONCE, TERM_EARLY, TERM_UNIT, OWNER_SHARE, BELONGS, DEPOSIT_SQL, METER_SQL, STATEMENT_OVERLAP, ibanKept(), EVENTS, LETTER_SQL, LEDGER_SQL,
    ADJUST_SQL, NOTICE_SQL,
  ].join('\n');
}

module.exports = { schema, tableSql, cancelled, ibanHolds };
