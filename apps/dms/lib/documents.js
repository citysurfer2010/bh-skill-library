'use strict';
/**
 * Documents of the DMS (21.12.2026): number D + 6 digits, the file stays in Google Drive (link, preview), here the
 * metadata like in d.velop: category, type, creditor (contact C000001), amounts (net, tax, gross, labour share for § 35a),
 * dates, property, contract (V000001), payment order in finance, channel and size.
 */
const { getDb, nowIso } = require('./db');
const categories = require('./categories');

const TEXT = { title: 200, summary: 1000, sender_name: 160, sender_iban: 34, creditor: 7, invoice_no: 80, property: 200, contract: 7, contract_no: 80, person: 120, doc_type: 40, currency: 3, problem: 500 };
const CENTS = ['net_cents', 'tax_cents', 'gross_cents', 'labor_cents'];
const DATES = ['doc_date', 'due_on'];
const CHANNELS = { drive_inbox: 'Drive-Eingang', import: 'Übernahme', mail: 'E-Mail', upload: 'Hochgeladen', scan: 'Scan', app: 'Andere App' };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const numberOf = (id) => `D${String(id).padStart(6, '0')}`;
const row = (r) => (r ? { ...r, uncertain: JSON.parse(r.uncertain || '[]'), channel_label: CHANNELS[r.channel] || r.channel,
  main_label: categories.labelOf(r.main_cat), sub_label: categories.labelOf(r.sub_cat), preview_url: r.drive_id ? `https://drive.google.com/file/d/${r.drive_id}/preview` : '' } : null);

function fields(input) {
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) if (input[k] !== undefined) out[k] = String(input[k] ?? '').trim().slice(0, max);
  if (out.creditor && !/^C\d{6}$/.test(out.creditor)) throw fail('Kreditor: Kontaktnummer C000000');
  if (out.contract && !/^V\d{6}$/.test(out.contract)) throw fail('Vertrag: Nummer V000000');
  if (out.doc_type && !categories.TYPES.includes(out.doc_type)) throw fail('Unbekannte Dokumentart');
  for (const k of CENTS) if (input[k] !== undefined) {
    const v = input[k] === '' || input[k] === null ? null : Number(input[k]);
    if (v !== null && !Number.isInteger(v)) throw fail('Beträge in Cent'); out[k] = v;
  }
  if (input.tax_rate !== undefined) { const v = input.tax_rate === '' || input.tax_rate === null ? null : Number(input.tax_rate); if (v !== null && !(v >= 0 && v <= 100)) throw fail('Steuersatz 0 bis 100'); out.tax_rate = v; }
  for (const k of DATES) if (input[k] !== undefined) { const v = input[k] || null; if (v && !DATE.test(v)) throw fail('Datum im Format JJJJ-MM-TT'); out[k] = v; }
  if (input.main_cat !== undefined) { const v = input.main_cat || null; if (v && categories.parentOf(v) !== null) throw fail('Hauptkategorie unbekannt'); /* exists and has no parent */ out.main_cat = v; }
  if (input.sub_cat !== undefined) {
    const v = input.sub_cat || null;
    if (v) { const parent = categories.parentOf(v); if (!parent) throw fail('Unterkategorie unbekannt'); out.sub_cat = v; if (out.main_cat === undefined) out.main_cat = parent; else if (out.main_cat !== parent) throw fail('Unterkategorie passt nicht zur Hauptkategorie'); } else out.sub_cat = null;
  }
  if (input.uncertain !== undefined) out.uncertain = JSON.stringify(input.uncertain || []);
  for (const k of ['status', 'drive_id', 'drive_url', 'original_id', 'file_name', 'mime', 'folder_id', 'folder_path', 'text_excerpt', 'channel', 'source_ref', 'pages', 'property_key', 'property_label', 'plan_name', 'plan_path', 'plan_problem']) if (input[k] !== undefined) out[k] = input[k];
  if (input.parent_id !== undefined) out.parent_id = input.parent_id == null ? null : Number(input.parent_id);
  if (input.size_bytes !== undefined) out.size_bytes = input.size_bytes == null ? null : Number(input.size_bytes);
  if (input.payment_id !== undefined) out.payment_id = input.payment_id == null ? null : Number(input.payment_id);
  if (out.channel && !CHANNELS[out.channel]) throw fail('Unbekannter Eingangskanal');
  return out;
}

function create(input, owner) {
  if (!input.drive_id) throw fail('Drive-Datei fehlt');
  const at = nowIso(); const f = { ...fields(input), owner, received_at: input.received_at || at, created_at: at, updated_at: at };
  const keys = Object.keys(f); const db = getDb();
  const id = Number(db.prepare(`INSERT INTO documents (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => f[k])).lastInsertRowid);
  db.prepare('UPDATE documents SET number = ? WHERE id = ?').run(numberOf(id), id);
  return get(id);
}

function update(ref, input) {
  const d = get(ref); if (!d) throw fail('Dokument nicht gefunden', 404);
  const f = fields(input);
  // A field set by a person is no longer uncertain.
  if (input.uncertain === undefined) f.uncertain = JSON.stringify(d.uncertain.filter((k) => !(k in input)));
  const keys = Object.keys(f);
  getDb().prepare(`UPDATE documents SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => f[k]), nowIso(), d.id);
  return get(d.id);
}

function get(ref) {
  const s = String(ref || '').toUpperCase(); const db = getDb();
  const d = row(/^D\d{6}$/.test(s) ? db.prepare('SELECT * FROM documents WHERE number = ?').get(s) : db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(s)));
  if (!d) return null;
  // the package it was taken from, the parts taken from it
  d.parent = d.parent_id ? db.prepare('SELECT number, title, file_name FROM documents WHERE id = ?').get(d.parent_id) || null : null;
  d.children = db.prepare('SELECT number, title, file_name, pages, sub_cat FROM documents WHERE parent_id = ? ORDER BY id').all(d.id).map((c) => ({ ...c, sub_label: categories.labelOf(c.sub_cat) }));
  return d;
}

/** Properties with their documents: [{ key, label, n, last }] */
const properties = () => getDb().prepare("SELECT property_key AS key, max(property_label) AS label, count(*) AS n, max(coalesce(doc_date, substr(received_at, 1, 10))) AS last FROM documents WHERE property_key <> '' GROUP BY property_key ORDER BY label").all();
const byDrive = (driveId) => row(getDb().prepare('SELECT * FROM documents WHERE drive_id = ? OR original_id = ?').get(String(driveId), String(driveId)));

/** List with search over title, sender, number, invoice number and text; filters main category and status. */
function list({ q = '', main = '', status = '', creditor = '', contract = '', property = '' } = {}) {
  const where = ['1 = 1']; const args = [];
  if (main) { where.push('main_cat = ?'); args.push(main); }
  // documents of a takeover waiting for approval only show on the control page
  if (!status) where.push("NOT (status = 'new' AND channel = 'import')");
  if (status) { const st = String(status).split(',').filter(Boolean); where.push(`status IN (${st.map(() => '?').join(', ')})`); args.push(...st); }
  if (creditor) { where.push('creditor = ?'); args.push(creditor); }
  if (contract) { where.push('contract = ?'); args.push(contract); }
  if (property) { where.push('property_key = ?'); args.push(property); }
  for (const w of String(q).trim().split(/\s+/).filter(Boolean)) {
    where.push('(title LIKE ? OR sender_name LIKE ? OR number LIKE ? OR invoice_no LIKE ? OR file_name LIKE ? OR text_excerpt LIKE ? OR property LIKE ?)');
    for (let i = 0; i < 7; i += 1) args.push(`%${w}%`);
  }
  const cols = 'id, number, status, main_cat, sub_cat, doc_type, title, sender_name, creditor, doc_date, received_at, gross_cents, property, property_key, plan_name, plan_path, plan_problem, property_label, parent_id, pages, contract, payment_id, file_name, channel, size_bytes, drive_url, uncertain, problem';
  const items = getDb().prepare(`SELECT ${cols} FROM documents WHERE ${where.join(' AND ')} ORDER BY coalesce(doc_date, substr(received_at, 1, 10)) DESC, id DESC LIMIT 3000`).all(...args).map(row);
  const c = getDb().prepare("SELECT sum(NOT (status = 'new' AND channel = 'import')) AS n, sum(status = 'review') AS review, sum(status = 'error') AS error, sum(status = 'new' AND channel = 'import') AS pending FROM documents").get();
  const perMain = Object.fromEntries(getDb().prepare("SELECT main_cat, count(*) AS n FROM documents WHERE NOT (status = 'new' AND channel = 'import') GROUP BY main_cat").all().map((r) => [r.main_cat || '', r.n]));
  return { items, counts: { all: c.n || 0, review: c.review || 0, error: c.error || 0, pending: c.pending || 0, main: perMain } };
}

module.exports = { create, update, get, byDrive, list, properties, numberOf, CHANNELS, fields };
