'use strict';
/**
 * Payment orders (21.12.2026): invoices that still have to be paid. They come from an upload, a mail or a Drive folder
 * (via the API for Zottel) or are typed in. Paying happens in the banking app with the QR code; here they are only
 * marked as paid, with the day. Duplicates (same source, or same IBAN, amount and invoice number) are refused.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { getDb, nowIso } = require('./db');
const { UPLOADS_DIR } = require('./config');
const iban = require('./iban');

const STATUS = ['open', 'paid', 'cancelled'];
const SOURCES = ['upload', 'mail', 'drive', 'manual', 'case'];
const TEXT = { payee: 140, bic: 11, reference: 140, invoice_no: 60, sender: 140, note: 1000, source_title: 300, person: 120 };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

const row = (r) => (r ? { ...r, uncertain: JSON.parse(r.uncertain || '[]'), iban_valid: iban.valid(r.iban), has_file: !!r.file_path, file_path: undefined } : null);

/** Checked fields of a create or change; unknown keys are ignored. */
function fields(input, partial) {
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) if (input[k] !== undefined) out[k] = String(input[k] ?? '').trim().slice(0, max);
  if (input.iban !== undefined) {
    const v = iban.clean(input.iban);
    if (v && !iban.valid(v)) throw fail('Die IBAN stimmt nicht (Prüfziffer)');
    out.iban = v;
  }
  if (input.unit_key !== undefined) { // the flat of a property invoice (estate_units)
    const u = String(input.unit_key || '');
    if (u && !getDb().prepare('SELECT 1 FROM estate_units WHERE unit_key = ?').get(u)) throw fail('Wohnung unbekannt');
    out.unit_key = u || null;
  }
  if (input.paid_from !== undefined) { // Bezahlkonto, one of the bank accounts
    const a = String(input.paid_from || '');
    if (a && !require('./pay-account').exists(a)) throw fail('Konto unbekannt');
    out.paid_from = a || null;
  }
  if (input.kind !== undefined) {
    const k = String(input.kind || '');
    if (k && !require('./invoice-kinds').exists(k)) throw fail('Art unbekannt');
    out.kind = k || null;
  }
  if (out.bic && !iban.validBic(out.bic)) throw fail('Die BIC stimmt nicht');
  if (out.bic) out.bic = iban.clean(out.bic);
  if (input.amount_cents !== undefined) {
    const c = input.amount_cents === null || input.amount_cents === '' ? null : Number(input.amount_cents);
    if (c !== null && (!Number.isInteger(c) || c < 1 || c > 99_999_999_999)) throw fail('Der Betrag stimmt nicht');
    out.amount_cents = c;
  }
  for (const k of ['due_on', 'invoice_on']) if (input[k] !== undefined) {
    const v = input[k] || null;
    if (v && !DATE.test(v)) throw fail('Datum im Format JJJJ-MM-TT');
    out[k] = v;
  }
  if (Array.isArray(input.uncertain)) out.uncertain = JSON.stringify(input.uncertain.filter((x) => typeof x === 'string').slice(0, 20));
  if (!partial && !SOURCES.includes(input.source || 'manual')) throw fail('Unbekannte Quelle');
  return out;
}

/** → id of an open or paid order that is the same invoice, or null. */
function duplicateOf(p) {
  const db = getDb();
  if (p.source_ref) { const r = db.prepare("SELECT id FROM payments WHERE source = ? AND source_ref = ? AND status != 'cancelled'").get(p.source, p.source_ref); if (r) return r.id; }
  if (p.iban && p.amount_cents && (p.invoice_no || p.reference)) {
    const r = db.prepare("SELECT id FROM payments WHERE iban = ? AND amount_cents = ? AND status != 'cancelled' AND ((? != '' AND invoice_no = ?) OR (? != '' AND reference = ?))")
      .get(p.iban, p.amount_cents, p.invoice_no || '', p.invoice_no || '', p.reference || '', p.reference || '');
    if (r) return r.id;
  }
  return null;
}

function saveFile(buffer, name, mime) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const ext = path.extname(String(name || '')).slice(0, 6).replace(/[^a-zA-Z0-9.]/g, '').toLowerCase();
  const file = `pay-${crypto.randomBytes(10).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, file), buffer);
  return { file_name: String(name || 'Rechnung').slice(0, 200), file_mime: mime, file_path: file };
}

/** → { id, duplicate } ; duplicate is the id of the existing order, then nothing new is stored. */
function create(input, by, file) {
  const f = fields(input, false);
  const source = input.source || 'manual';
  const base = { ...f, source, source_ref: input.source_ref ? String(input.source_ref).slice(0, 200) : null, source_url: /^https:\/\//.test(input.source_url || '') ? String(input.source_url).slice(0, 500) : null };
  const dup = duplicateOf(base);
  if (dup) return { id: dup, duplicate: true };
  const stored = file ? saveFile(file.buffer, file.name, file.mime) : {};
  if (!base.paid_from) base.paid_from = require('./pay-account').defaultFor(base);
  const all = { ...base, ...stored, created_by: String(by), created_at: nowIso(), updated_at: nowIso() };
  const keys = Object.keys(all);
  const info = getDb().prepare(`INSERT INTO payments (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => all[k]));
  const id = Number(info.lastInsertRowid);
  require('./claims').sync(id); // an invoice of a kind gets its claims (Krankenkasse → PKV, Beihilfe)
  return { id, duplicate: false };
}

/** A payment of a private case is only there for who made the case. */
const visible = (p, viewer) => !p.private_to || p.private_to === viewer;

function list(status, viewer = '') {
  require('./pay-account').fill();
  require('./payment-match').matchBank(); // cheap: only open orders with an amount, one indexed query each
  const s = STATUS.includes(status) ? status : 'open';
  const order = s === 'paid' ? 'paid_on DESC, id DESC' : "coalesce(due_on, '9999') ASC, id DESC";
  const rows = getDb().prepare(`SELECT * FROM payments WHERE status = ? AND (private_to IS NULL OR private_to = ?) ORDER BY ${order} LIMIT 500`).all(s, viewer).map(row);
  const counts = Object.fromEntries(getDb().prepare('SELECT status, count(*) AS n, sum(amount_cents) AS cents FROM payments WHERE private_to IS NULL OR private_to = ? GROUP BY status').all(viewer).map((c) => [c.status, { n: c.n, cents: c.cents || 0 }]));
  return { status: s, items: rows, counts };
}

const get = (id) => row(getDb().prepare('SELECT * FROM payments WHERE id = ?').get(Number(id)));

function update(id, input) {
  const f = fields(input, true);
  // a person chose the account: no later preselection replaces it
  if (input.paid_from !== undefined) f.paid_from_origin = null;
  if (f.uncertain === undefined && Object.keys(f).length) {
    // A field the person changed is no longer uncertain.
    const left = (get(id)?.uncertain || []).filter((k) => !(k in f));
    f.uncertain = JSON.stringify(left);
  }
  // A new patient goes into the Verwendungszweck too, unless the reference was changed by hand in the same step.
  if (f.person && !('reference' in f)) {
    const before = get(id); const { purpose } = require('./payment-extract');
    if (before) { const base = before.person ? String(before.reference || '').replace(`, ${before.person}`, '').replace(before.person, '').trim() : before.reference; f.reference = purpose(base, f.person); }
  }
  // a new flat brings its property account, unless the account is chosen in the same step or was changed by hand before
  if ('unit_key' in f && !('paid_from' in f)) {
    const before = get(id); const pa = require('./pay-account');
    if (before && (!before.paid_from || before.paid_from === pa.defaultFor(before))) f.paid_from = pa.defaultFor({ unit_key: f.unit_key });
  }
  // what a person confirmed in BH Vorgänge changes: confirm again
  const now = get(id);
  if (now && ['payee', 'iban', 'bic', 'amount_cents', 'reference', 'invoice_no'].some((k) => k in f && (f[k] ?? '') !== (now[k] ?? ''))) f.confirmed = 0;
  const keys = Object.keys(f); if (!keys.length) return !!get(id);
  const ok = getDb().prepare(`UPDATE payments SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => f[k]), nowIso(), Number(id)).changes > 0;
  if (ok && 'kind' in f) require('./claims').sync(id);
  return ok;
}

/** status paid with the day (default today), open again, or cancelled ("nicht zahlen"). */
function setStatus(id, status, { on, by, from } = {}) {
  if (!STATUS.includes(status)) throw fail('Unbekannter Status');
  const day = status === 'paid' ? (on || new Date().toISOString().slice(0, 10)) : null;
  if (day && !DATE.test(day)) throw fail('Datum im Format JJJJ-MM-TT');
  const account = from ? getDb().prepare('SELECT name FROM accounts WHERE name = ?').get(String(from))?.name : null;
  if (from && !account) throw fail('Konto unbekannt');
  // the Bezahlkonto stays when nothing new is given (also when the order is opened again)
  return getDb().prepare('UPDATE payments SET status = ?, paid_on = ?, paid_by = ?, paid_from = coalesce(?, paid_from), paid_from_planned = NULL, tx_id = NULL, updated_at = ? WHERE id = ?').run(status, day, day ? String(by || '') : null, account, nowIso(), Number(id)).changes > 0;
}

function remove(id) {
  const r = getDb().prepare('SELECT file_path FROM payments WHERE id = ?').get(Number(id));
  if (!r) return false;
  if (r.file_path) fs.rmSync(path.join(UPLOADS_DIR, r.file_path), { force: true });
  return getDb().prepare('DELETE FROM payments WHERE id = ?').run(Number(id)).changes > 0;
}

function file(id) {
  const r = getDb().prepare('SELECT file_path, file_name, file_mime FROM payments WHERE id = ?').get(Number(id));
  if (!r?.file_path) return null;
  const p = path.join(UPLOADS_DIR, path.basename(r.file_path));
  return fs.existsSync(p) ? { path: p, name: r.file_name, mime: r.file_mime } : null;
}

module.exports = { visible, create, list, get, update, setStatus, remove, file, duplicateOf, STATUS, SOURCES };
