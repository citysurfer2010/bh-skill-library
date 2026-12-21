'use strict';
/**
 * Claims (21.12.2026): an invoice of a kind with targets (Krankenkasse → PKV, Beihilfe) gets one claim per target.
 * Status open → submitted (day, file number) → settled (refund, day) or rejected; skipped when it is not handed in.
 * People carry a share per target; expected refund = amount × share, own part = amount − refunds (or expected).
 */
const { getDb, nowIso } = require('./db');
const kinds = require('./invoice-kinds');

const STATUS = ['open', 'submitted', 'settled', 'rejected', 'skipped'];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (m, status = 400) => Object.assign(new Error(m), { status });
const db = () => getDb();

/** Brings the claims of an invoice in line with its kind: missing ones open, untouched foreign ones go. */
function sync(paymentId) {
  const p = db().prepare('SELECT id, kind FROM payments WHERE id = ?').get(Number(paymentId));
  if (!p) return;
  const want = p.kind ? kinds.targetsOf(p.kind).map((t) => t.code) : [];
  for (const t of want) db().prepare('INSERT OR IGNORE INTO claims (payment_id, target, updated_at) VALUES (?, ?, ?)').run(p.id, t, nowIso());
  // Claims already handed in stay, even when the kind changes: they happened.
  db().prepare(`DELETE FROM claims WHERE payment_id = ? AND status = 'open'${want.length ? ` AND target NOT IN (${want.map(() => '?').join(',')})` : ''}`).run(p.id, ...want);
}

/** The person an invoice is for: by name or alias, case-insensitive. */
function personOf(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return null;
  return people().find((x) => [x.name, ...x.aliases.split(',')].map((s) => s.trim().toLowerCase()).filter(Boolean).some((a) => n.includes(a) || a.includes(n))) || null;
}

function people() {
  const shares = db().prepare('SELECT * FROM claim_shares').all();
  return db().prepare('SELECT * FROM claim_people ORDER BY name').all().map((x) => ({ ...x, shares: Object.fromEntries(shares.filter((s) => s.person_id === x.id).map((s) => [s.target, s.percent])) }));
}

function savePerson({ id, name, aliases = '', shares = {} }) {
  const n = String(name || '').trim().slice(0, 80);
  if (!n) throw fail('Name fehlt');
  let pid = Number(id) || null;
  if (pid) db().prepare('UPDATE claim_people SET name = ?, aliases = ? WHERE id = ?').run(n, String(aliases).slice(0, 200), pid);
  else pid = Number(db().prepare('INSERT INTO claim_people (name, aliases, created_at) VALUES (?, ?, ?)').run(n, String(aliases).slice(0, 200), nowIso()).lastInsertRowid);
  for (const [t, v] of Object.entries(shares || {})) {
    if (!db().prepare('SELECT 1 FROM claim_targets WHERE code = ?').get(t)) throw fail('Kostenträger unbekannt');
    const pct = Number(v);
    if (v === '' || v === null) { db().prepare('DELETE FROM claim_shares WHERE person_id = ? AND target = ?').run(pid, t); continue; }
    if (!Number.isInteger(pct) || pct < 0 || pct > 100) throw fail('Anteil 0 bis 100 %');
    db().prepare('INSERT INTO claim_shares (person_id, target, percent) VALUES (?, ?, ?) ON CONFLICT (person_id, target) DO UPDATE SET percent = excluded.percent').run(pid, t, pct);
  }
  return people().find((x) => x.id === pid);
}
const removePerson = (id) => db().prepare('DELETE FROM claim_people WHERE id = ?').run(Number(id)).changes > 0;

/** Changes one claim; a status needs its day (submitted_on, refund_on), defaulting to today. */
function setClaim(paymentId, target, input) {
  const c = db().prepare('SELECT * FROM claims WHERE payment_id = ? AND target = ?').get(Number(paymentId), String(target));
  if (!c) throw fail('Antrag nicht gefunden', 404);
  const next = { ...c };
  if (input.status !== undefined) { if (!STATUS.includes(input.status)) throw fail('Unbekannter Status'); next.status = input.status; }
  for (const k of ['submitted_on', 'refund_on']) if (input[k] !== undefined) { if (input[k] && !DATE.test(input[k])) throw fail('Datum im Format JJJJ-MM-TT'); next[k] = input[k] || null; }
  if (input.reference !== undefined) next.reference = String(input.reference || '').trim().slice(0, 80);
  if (input.note !== undefined) next.note = String(input.note || '').trim().slice(0, 500);
  if (input.refund_cents !== undefined) { const v = input.refund_cents === null || input.refund_cents === '' ? null : Number(input.refund_cents); if (v !== null && (!Number.isInteger(v) || v < 0)) throw fail('Betrag ungültig'); next.refund_cents = v; }
  const today = new Date().toISOString().slice(0, 10);
  if (['submitted', 'settled', 'rejected'].includes(next.status) && !next.submitted_on) next.submitted_on = today;
  if (next.status === 'settled' && !next.refund_on) next.refund_on = today;
  if (next.status === 'open') Object.assign(next, { submitted_on: null, refund_on: null, refund_cents: null });
  db().prepare('UPDATE claims SET status = ?, submitted_on = ?, reference = ?, refund_cents = ?, refund_on = ?, note = ?, updated_at = ? WHERE id = ?')
    .run(next.status, next.submitted_on, next.reference, next.refund_cents, next.refund_on, next.note, nowIso(), c.id);
  return claimsOf(paymentId);
}

/** Claims of an invoice with the expected refund per target and the own part. */
function claimsOf(paymentId) {
  const p = db().prepare('SELECT id, amount_cents, person FROM payments WHERE id = ?').get(Number(paymentId));
  if (!p) return null;
  const who = personOf(p.person);
  const items = db().prepare('SELECT c.*, t.label FROM claims c JOIN claim_targets t ON t.code = c.target WHERE c.payment_id = ? ORDER BY t.sort').all(p.id)
    .map((c) => ({ ...c, expected_cents: who && who.shares[c.target] != null && p.amount_cents ? Math.round(p.amount_cents * who.shares[c.target] / 100) : null }));
  const back = items.reduce((s, c) => s + (c.status === 'settled' ? c.refund_cents || 0 : c.status === 'rejected' || c.status === 'skipped' ? 0 : c.expected_cents || 0), 0);
  return { person: who ? { id: who.id, name: who.name } : null, items, own_cents: p.amount_cents ? Math.max(0, p.amount_cents - back) : null };
}

/** Invoices of a kind for the list: todo (something to hand in), waiting (handed in, no refund), done, all. */
function list(kind, view = 'todo') {
  const rows = db().prepare('SELECT * FROM payments WHERE kind = ? AND status != ? ORDER BY coalesce(invoice_on, created_at) DESC LIMIT 500').all(String(kind), 'cancelled');
  const all = rows.map((p) => {
    const c = claimsOf(p.id);
    // final: every claim is settled, rejected or skipped, so the own part is no longer an estimate
    return { id: p.id, payee: p.payee, amount_cents: p.amount_cents, invoice_on: p.invoice_on, status: p.status, items: c.items, own_cents: c.own_cents,
      person: p.person, person_known: !!c.person, final: c.items.every((x) => ['settled', 'rejected', 'skipped'].includes(x.status)) };
  });
  const state = (x) => (x.items.some((c) => c.status === 'open') ? 'todo' : x.items.some((c) => c.status === 'submitted') ? 'waiting' : 'done');
  const counts = { todo: 0, waiting: 0, done: 0, all: all.length };
  for (const x of all) counts[state(x)] += 1;
  return { kind, view, counts, items: view === 'all' ? all : all.filter((x) => state(x) === view) };
}

module.exports = { sync, people, savePerson, removePerson, personOf, setClaim, claimsOf, list, STATUS };
