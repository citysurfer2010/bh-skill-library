'use strict';
/**
 * One versioned raise of the types of an existing database (26.12.2). Missing fields, statuses and sub types are added, an entry
 * still exactly as version 26.12.1 shipped it follows the new default, anything changed by hand stays. Cases are not touched.
 */
const VERSION = 3;
const status = (s) => { const [key, label, phase] = s.split('|'); return { key, label, phase }; };
const field = (s) => { const [key, label, kind = 'text'] = s.split('|'); return { key, label, kind }; };

/** What 26.12.1 shipped, for the types that changed; `order` gives the old sort position of all of them. */
const OLD = {
  order: ['property_admin', 'utility_statement_year', 'utility_statement', 'damage', 'rental', 'document_request', 'tax', 'payment', 'contract', 'family', 'tech', 'other'],
  damage: {
    label: 'Schaden/Reparatur', fields: ['damage_date|Schadensdatum|date', 'insurer|Versicherung', 'claim_no|Schadennummer'].map(field),
    statuses: ['open|Gemeldet|open', 'commissioned|Handwerker beauftragt|in_progress', 'in_progress|In Arbeit|in_progress', 'waiting_insurer|Wartet auf Versicherung|waiting', 'waiting|Wartet auf andere|waiting', 'done|Erledigt|done'].map(status),
  },
  payment: {
    label: 'Zahlung/Forderung', fields: ['amount|Betrag|money', 'counterparty|Gegenseite'].map(field),
    statuses: ['open|Offen|open', 'in_progress|In Arbeit|in_progress', 'waiting|Wartet auf andere|waiting', 'done|Erledigt|done'].map(status),
    // now part of the payment block; removed only when nobody changed them and no case has a value
    retired: ['amount', 'counterparty'],
  },
};

const idOf = (x) => x.key ?? x;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Three-way merge of a list by key (or string): `current` wins unless it still is the old default. */
function merge(current, before, next) {
  const out = [...current];
  let at = 0;
  for (const item of next) {
    const i = out.findIndex((x) => idOf(x) === idOf(item));
    const old = before.find((x) => idOf(x) === idOf(item));
    if (i >= 0) { if (old && same(out[i], old)) out[i] = item; at = i + 1; continue; }
    // in the old default and gone now: somebody removed it on purpose
    if (!old) { out.splice(at, 0, item); at += 1; }
  }
  return out;
}

const used = (conn, type, key) => conn.prepare('SELECT fields FROM cases WHERE type = ?').all(type).some((c) => JSON.parse(c.fields)[key] !== undefined);

function raise(conn, row, next) {
  const old = OLD[row.key] || {};
  const set = {};
  const json = (c) => JSON.parse(row[c]);
  if (!row.grp) set.grp = next.grp;
  if (old.label && row.label === old.label) set.label = next.label;
  if (row.sort === (OLD.order.indexOf(row.key) + 1) * 10) set.sort = next.sort;
  let fields = merge(json('fields'), old.fields || next.fields, next.fields);
  fields = fields.filter((f) => !(old.retired?.includes(f.key) && old.fields.some((o) => same(o, f)) && !used(conn, row.key, f.key)));
  // the step lists of the old types did not change in this version, so they stay as they are
  for (const [col, value] of [['fields', fields], ['statuses', merge(json('statuses'), old.statuses || next.statuses, next.statuses)]]) if (!same(value, json(col))) set[col] = JSON.stringify(value);
  if (!json('subtypes').length && next.subtypes.length) set.subtypes = JSON.stringify(next.subtypes);
  if (row.extra === '{}') set.extra = JSON.stringify(next.extra);
  const cols = Object.keys(set);
  if (cols.length) conn.prepare(`UPDATE case_types SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE key = ?`).run(...cols.map((c) => set[c]), row.key);
}

/** Version 3 (27.12.3): the day of receipt of a statement got a shorter label; one changed by hand stays. */
function rename(conn) {
  const row = conn.prepare("SELECT fields FROM case_types WHERE key = 'utility_statement'").get();
  if (!row) return;
  const fields = JSON.parse(row.fields).map((f) => (f.key === 'received_on' && f.label === 'Zugang nachgewiesen am' ? { ...f, label: 'Zugegangen am' } : f));
  conn.prepare("UPDATE case_types SET fields = ? WHERE key = 'utility_statement'").run(JSON.stringify(fields));
}

function upgrade(conn, rows) {
  const at = conn.prepare('PRAGMA user_version').get().user_version;
  if (at >= VERSION) return;
  conn.exec('BEGIN IMMEDIATE');
  try {
    for (const key of at < 2 ? OLD.order : []) {
      const row = conn.prepare('SELECT * FROM case_types WHERE key = ?').get(key);
      if (row) raise(conn, row, rows.find((r) => r.key === key));
    }
    // types somebody made before there were groups
    conn.exec("UPDATE case_types SET grp = 'Sonstiges' WHERE coalesce(grp, '') = ''");
    rename(conn);
    conn.exec(`PRAGMA user_version = ${VERSION}; COMMIT`);
  } catch (e) { conn.exec('ROLLBACK'); throw e; }
}

module.exports = { upgrade, merge, VERSION };
