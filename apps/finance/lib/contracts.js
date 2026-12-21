'use strict';
/**
 * Running contracts (21.12.2026): insurance, energy, telephone, rent, subscriptions … each with a fixed number V + 6 digits
 * (V000001) and its partner from the contacts app (C000001). Bank bookings and payment orders are assigned to a contract
 * when the counterparty names the partner (name, other spellings) or the contract number and the amount fits, so the question
 * "which contract was this insurance payment for?" has one answer.
 */
const { getDb, nowIso } = require('./db');

const KINDS = { insurance: 'Versicherung', energy: 'Strom / Gas / Wärme', telecom: 'Telefon / Internet', rent: 'Miete / Wohngeld', loan: 'Kredit', subscription: 'Abo / Mitgliedschaft', service: 'Wartung / Dienstleistung', tax: 'Steuer / Abgabe', other: 'Sonstiges' };
const INTERVALS = { monthly: ['monatlich', 12], quarterly: ['vierteljährlich', 4], half_year: ['halbjährlich', 2], yearly: ['jährlich', 1], once: ['einmalig', 0] };
const STATUS = { active: 'Aktiv', cancelled: 'Gekündigt', ended: 'Beendet' };
const TEXT = { title: 160, partner: 7, partner_name: 160, partner_terms: 500, contract_no: 80, person: 120, notice: 120, account: 120, drive_url: 500, note: 4000 };
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const numberOf = (id) => `V${String(id).padStart(6, '0')}`;
const monthly = (c) => (c.amount_cents && INTERVALS[c.interval]?.[1] ? Math.round((c.amount_cents * INTERVALS[c.interval][1]) / 12) : 0);

function fields(input, partial) {
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) if (input[k] !== undefined) out[k] = String(input[k] ?? '').trim().slice(0, max);
  if (out.partner && !/^C\d{6}$/.test(out.partner)) throw fail('Vertragspartner: Kontaktnummer C000000');
  for (const [k, list] of [['kind', KINDS], ['interval', INTERVALS], ['status', STATUS]]) {
    if (input[k] !== undefined) { if (!list[input[k]]) throw fail(`Unbekannter Wert für ${k}`); out[k] = input[k]; }
  }
  for (const k of ['start_on', 'end_on', 'cancel_by']) {
    if (input[k] !== undefined) { const v = input[k] || null; if (v && !DATE.test(v)) throw fail('Datum im Format JJJJ-MM-TT'); out[k] = v; }
  }
  if (input.amount_cents !== undefined) {
    const c = input.amount_cents === '' || input.amount_cents === null ? null : Number(input.amount_cents);
    if (c !== null && (!Number.isInteger(c) || c < 0)) throw fail('Der Betrag stimmt nicht'); out.amount_cents = c;
  }
  if (input.unit_key !== undefined) {
    const u = String(input.unit_key || '');
    if (u && !getDb().prepare('SELECT 1 FROM estate_units WHERE unit_key = ?').get(u)) throw fail('Wohnung unbekannt'); out.unit_key = u || null;
  }
  if (!partial && !out.title) throw fail('Bezeichnung fehlt');
  if (partial && out.title === '') throw fail('Bezeichnung fehlt');
  return out;
}

const row = (r) => (r ? { ...r, monthly_cents: monthly(r), kind_label: KINDS[r.kind], interval_label: INTERVALS[r.interval]?.[0], status_label: STATUS[r.status] } : null);

function create(input, by) {
  const f = fields({ kind: 'other', interval: 'monthly', status: 'active', ...input }, false); const at = nowIso();
  const all = { ...f, created_by: String(by || ''), created_at: at, updated_at: at }; const keys = Object.keys(all); const db = getDb();
  const id = Number(db.prepare(`INSERT INTO contracts (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => all[k])).lastInsertRowid);
  db.prepare('UPDATE contracts SET number = ? WHERE id = ?').run(numberOf(id), id);
  assign(id);
  return get(id);
}

function update(ref, input) {
  const c = get(ref); if (!c) throw fail('Vertrag nicht gefunden', 404);
  const f = fields(input, true); const keys = Object.keys(f); if (!keys.length) return c;
  getDb().prepare(`UPDATE contracts SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => f[k]), nowIso(), c.id);
  if (keys.some((k) => ['partner_name', 'partner_terms', 'contract_no', 'amount_cents', 'interval'].includes(k))) assign(c.id);
  return get(c.id);
}

/** By id or number, with its bookings and payment orders. */
function get(ref) {
  const s = String(ref || '').toUpperCase(); const db = getDb();
  const c = row(/^V\d{6}$/.test(s) ? db.prepare('SELECT * FROM contracts WHERE number = ?').get(s) : db.prepare('SELECT * FROM contracts WHERE id = ?').get(Number(s)));
  if (!c) return null;
  c.transactions = db.prepare('SELECT id, booked_on, amount_cents, counterparty, text, account FROM transactions WHERE contract_id = ? ORDER BY booked_on DESC LIMIT 60').all(c.id);
  c.payments = db.prepare('SELECT id, payee, amount_cents, status, invoice_on, paid_on FROM payments WHERE contract_id = ? ORDER BY id DESC LIMIT 30').all(c.id);
  const year = new Date().getFullYear();
  c.paid_this_year_cents = -db.prepare("SELECT coalesce(sum(amount_cents), 0) AS s FROM transactions WHERE contract_id = ? AND booked_on >= ?").get(c.id, `${year}-01-01`).s;
  return c;
}

function list(view = 'active') {
  const soon = new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10);
  const all = getDb().prepare('SELECT c.*, (SELECT count(*) FROM transactions t WHERE t.contract_id = c.id) AS tx_count FROM contracts c ORDER BY c.title COLLATE NOCASE').all().map(row);
  const pick = { active: (c) => c.status === 'active', ending: (c) => c.status === 'active' && c.cancel_by && c.cancel_by <= soon, ended: (c) => c.status !== 'active', all: () => true };
  const counts = Object.fromEntries(Object.entries(pick).map(([k, f]) => [k, all.filter(f).length]));
  return { items: all.filter(pick[view] || pick.active), counts, monthly_cents: all.filter(pick.active).reduce((s, c) => s + c.monthly_cents, 0) };
}

const norm = (s) => String(s || '').toLowerCase().replace(/\b(gmbh|mbh|ag|kg|se|vvag|a\.g\.|e\.v\.|co)\b/g, ' ').replace(/[^a-z0-9äöüß]+/g, ' ').trim();
/** Bookings and payment orders of a contract: counterparty or text names the partner or the contract number; the amount
 *  (if the contract has one) within 15 %. Only bookings without a contract are taken; set ones stay. → number assigned. */
function assign(id) {
  const db = getDb(); const c = db.prepare('SELECT * FROM contracts WHERE id = ?').get(id); if (!c) return 0;
  const terms = [c.partner_name, ...String(c.partner_terms || '').split(/[;,\n]/)].map(norm).filter((t) => t.length >= 3); // whole words, so a short spelling like "SWM" is safe
  const no = norm(c.contract_no).replace(/\s/g, '');
  if (!terms.length && no.length < 5) return 0;
  const fits = (cents) => !c.amount_cents || Math.abs(Math.abs(cents) - c.amount_cents) <= c.amount_cents * 0.15;
  const named = (text) => { const t = ` ${norm(text)} `; return terms.some((x) => t.includes(` ${x} `)) || (no.length >= 5 && t.replace(/\s/g, '').includes(no)); };
  let n = 0;
  const setTx = db.prepare('UPDATE transactions SET contract_id = ? WHERE id = ? AND contract_id IS NULL');
  for (const t of db.prepare('SELECT id, amount_cents, counterparty, text FROM transactions WHERE contract_id IS NULL AND amount_cents < 0').all()) {
    if (fits(t.amount_cents) && named(`${t.counterparty} ${t.text}`)) n += setTx.run(c.id, t.id).changes;
  }
  const setPay = db.prepare('UPDATE payments SET contract_id = ? WHERE id = ? AND contract_id IS NULL');
  for (const p of db.prepare('SELECT id, amount_cents, payee, reference FROM payments WHERE contract_id IS NULL').all()) {
    if (fits(p.amount_cents || 0) && named(`${p.payee} ${p.reference}`)) n += setPay.run(c.id, p.id).changes;
  }
  return n;
}

/** A booking moved by hand to another contract or to none. */
function setTransaction(txId, ref) {
  const c = ref ? get(ref) : null; if (ref && !c) throw fail('Vertrag nicht gefunden', 404);
  return getDb().prepare('UPDATE transactions SET contract_id = ? WHERE id = ?').run(c ? c.id : null, Number(txId)).changes > 0;
}

module.exports = { create, update, get, list, assign, setTransaction, numberOf, monthly, KINDS, INTERVALS, STATUS };
