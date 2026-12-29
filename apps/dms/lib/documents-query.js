'use strict';
/** Lists of documents (21.12.2026): search, filters (also by reference), counts, properties. Confidential ones only for those who may see them. */
const { getDb } = require('./db');
const links = require('./links');
const { row, visibleSql, RETRIED_SQL } = require('./doc-row');

const COLS = 'id, number, mail_own_scan, status, main_cat, doc_type, direction, confidential, title, subject, sender_name, sender_contact, doc_date, received_at, period_from, period_to, tax_year, keep_until, gross_cents, plan_name, plan_path, plan_problem, parent_id, pages, file_name, channel, mail_url, size_bytes, drive_url, uncertain, problem, tries, owner, '
  + "(SELECT group_concat(label, ' · ') FROM document_links l WHERE l.document_id = documents.id AND l.kind IN ('unit', 'building')) AS place_labels";

/** filters: q, main, status, type, sender (C-number), link ("unit:<unit_key>", all documents about this flat) */
function list({ q = '', main = '', status = '', type = '', sender = '', link = '' } = {}, viewer) {
  const vis = visibleSql(viewer); const where = [vis.sql]; const args = [...vis.args];
  if (main) { where.push('main_cat = ?'); args.push(main); }
  if (type) { where.push('doc_type = ?'); args.push(type); }
  // documents of a takeover waiting for approval only show on the control page
  if (!status) where.push("NOT (status = 'new' AND channel = 'import')");
  if (status) { const st = String(status).split(',').filter(Boolean); where.push(`status IN (${st.map(() => '?').join(', ')})`); args.push(...st); if (st.includes('review')) where.push(`NOT ${RETRIED_SQL}`); }
  if (sender) { where.push('sender_contact = ?'); args.push(sender); }
  if (link) {
    const l = links.parse(link); if (!l) throw Object.assign(new Error('Bezug: Form art:kennung'), { status: 400 });
    where.push('EXISTS (SELECT 1 FROM document_links k WHERE k.document_id = documents.id AND k.kind = ? AND k.ref = ?)'); args.push(l.kind, l.ref);
  }
  for (const w of String(q).trim().split(/\s+/).filter(Boolean)) {
    where.push('(title LIKE ? OR sender_name LIKE ? OR number LIKE ? OR invoice_no LIKE ? OR file_name LIKE ? OR text_excerpt LIKE ? OR EXISTS (SELECT 1 FROM document_links k WHERE k.document_id = documents.id AND k.label LIKE ?))');
    for (let i = 0; i < 7; i += 1) args.push(`%${w}%`);
  }
  const db = getDb();
  const items = db.prepare(`SELECT ${COLS} FROM documents WHERE ${where.join(' AND ')} ORDER BY coalesce(doc_date, substr(received_at, 1, 10)) DESC, id DESC LIMIT 3000`).all(...args).map(row).map(({ owner, ...d }) => d);
  const c = db.prepare(`SELECT sum(NOT (status = 'new' AND channel = 'import')) AS n, sum(status = 'review') AS review, sum(status = 'error' AND NOT ${RETRIED_SQL}) AS error, sum(status = 'new' AND channel = 'import') AS pending FROM documents WHERE ${vis.sql}`).get(...vis.args);
  const perMain = Object.fromEntries(db.prepare(`SELECT main_cat, count(*) AS n FROM documents WHERE NOT (status = 'new' AND channel = 'import') AND ${vis.sql} GROUP BY main_cat`).all(...vis.args).map((r) => [r.main_cat || '', r.n]));
  return { items, counts: { all: c.n || 0, review: c.review || 0, error: c.error || 0, pending: c.pending || 0, main: perMain } };
}

/** Flats and buildings with their documents: [{ key: "unit:<ref>", kind, ref, label, n, last }] */
function properties(viewer) {
  const vis = visibleSql(viewer, 'd.');
  return getDb().prepare(`SELECT l.kind || ':' || l.ref AS key, l.kind, l.ref, max(l.label) AS label, count(DISTINCT d.id) AS n, max(coalesce(d.doc_date, substr(d.received_at, 1, 10))) AS last
    FROM document_links l JOIN documents d ON d.id = l.document_id WHERE l.kind IN ('unit', 'building') AND ${vis.sql} GROUP BY l.kind, l.ref ORDER BY label`).all(...vis.args);
}

/** What was filed for this person in the last days, with the text a caller needs to say what it belongs to. No outgoing post of another app, no old papers taken over (channel import): they start no cases. */
const recent = (owner, days) => getDb().prepare(`SELECT number, title, sender_name, doc_date, summary, mail_id, substr(text_excerpt, 1, 6000) AS text FROM documents
  WHERE owner = ? AND created_at >= ? AND status = 'filed' AND channel NOT IN ('app', 'import') AND drive_id NOT LIKE 'pending:%' ORDER BY id`).all(owner, new Date(Date.now() - days * 86_400_000).toISOString());

module.exports = { list, properties, recent };
