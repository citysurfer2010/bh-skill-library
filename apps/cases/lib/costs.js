'use strict';
/**
 * Costs of a case (26.12.2), for every type: one row per invoice or refund (negative). This table is the one source of repair
 * costs; other apps read it through /api/external/costs. A booking of BH Finanzen is suggested and confirmed by a person.
 */
const { getDb, tx, nowIso } = require('./db');
const { fail } = require('./errors');
const { isDay } = require('./dates');
const { load, canSee, visibleSql } = require('./access');
const events = require('./events');
const tree = require('./tree');
const apps = require('./apps');
const { repairFacts } = require('./repair-facts');

const BEARERS = { owner: 'Eigentümer', tenant: 'Mieter', hoa: 'WEG', insurance: 'Versicherung', open: 'Offen' };
const PAYERS = { owner: 'Eigentümer', tenant: 'Mieter', hoa: 'WEG', insurance: 'Versicherung', other: 'Andere Person' };
const ALLOCATE = { yes: 'Ja', no: 'Nein', open: 'Offen' };
const euro = (cents) => `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const row = (r) => ({ ...r, bearer_label: BEARERS[r.bearer] || '', paid_by_label: r.paid_by === 'other' ? r.paid_by_name || PAYERS.other : PAYERS[r.paid_by] || '' });
const rowsOf = (ids) => (ids.length ? getDb().prepare(`SELECT * FROM case_costs WHERE case_id IN (${ids.map(() => '?').join(', ')}) ORDER BY id`).all(...ids).map(row) : []);

/** Total and paid are the costs, refunds (negative rows) stand on their own. */
function sums(rows) {
  const out = { total: 0, paid: 0, open: 0, refunded: 0 };
  for (const r of rows) {
    if (r.amount_cents < 0) out.refunded -= r.amount_cents;
    else { out.total += r.amount_cents; out[r.paid_on ? 'paid' : 'open'] += r.amount_cents; }
  }
  return out;
}

/** The case and everything below it the person may see. */
const subtree = (c, viewer) => [c, ...tree.descendants(c.id).filter((d) => canSee(d, viewer))].map((x) => x.id);

function list(c, viewer) {
  const items = rowsOf([c.id]);
  const below = subtree(c, viewer);
  return { items, sums: sums(items), with_below: below.length > 1 ? sums(rowsOf(below)) : null };
}

/** Sum of several cases with what is below them: every row once. */
const totalOf = (cases, viewer) => sums(rowsOf([...new Set(cases.flatMap((c) => subtree(c, viewer)))])).total;

function fields(input, current = {}) {
  const out = {};
  const text = (k, max) => { if (input[k] !== undefined) out[k] = String(input[k] ?? '').trim().slice(0, max); };
  text('description', 200); text('invoice_no', 60); text('account', 120); text('paid_by_name', 100);
  if (input.amount_cents !== undefined) {
    const n = Number(input.amount_cents);
    if (!Number.isInteger(n) || !n || Math.abs(n) > 1e11) throw fail('Betrag in ganzen Cent, nicht 0 (Erstattung mit Minus)');
    out.amount_cents = n;
  }
  for (const k of ['invoice_on', 'paid_on']) if (input[k] !== undefined) {
    const v = input[k] || null;
    if (v && !isDay(v)) throw fail('Datum als JJJJ-MM-TT');
    out[k] = v;
  }
  const choice = (k, map, name, empty) => {
    if (input[k] === undefined) return;
    const v = String(input[k] || empty);
    if (v && !map[v]) throw fail(`${name}: ${Object.keys(map).join(', ')}`);
    out[k] = v;
  };
  choice('bearer', BEARERS, 'Kostenträger', ''); choice('paid_by', PAYERS, 'Bezahlt von', ''); choice('allocate', ALLOCATE, 'Umlegen', 'open');
  if (input.issuer !== undefined) {
    const v = typeof input.issuer === 'string' ? { label: input.issuer } : input.issuer || {};
    const ref = String(v.ref || '').trim();
    if (ref && !/^C\d{6}$/.test(ref)) throw fail('Rechnungssteller: Kontaktnummer wie C000001');
    Object.assign(out, { issuer_ref: ref, issuer_label: String(v.label || ref).trim().slice(0, 200) });
  }
  if (input.document_ref !== undefined) {
    const v = String(input.document_ref || '').trim();
    if (v && !/^D\d{6}$/.test(v)) throw fail('Beleg: Dokument wie D000001');
    out.document_ref = v;
  }
  if ((out.description ?? current.description ?? '') === '') throw fail('Beschreibung fehlt');
  if ((out.amount_cents ?? current.amount_cents) === undefined) throw fail('Betrag in ganzen Cent fehlt');
  return out;
}

const find = (c, id) => {
  const r = getDb().prepare('SELECT * FROM case_costs WHERE id = ? AND case_id = ?').get(Number(id) || 0, c.id);
  if (!r) throw fail('Kostenzeile nicht gefunden', 404);
  return { ...r };
};
const note = (c, actor, text) => events.add(c.id, actor, { kind: 'cost', text });
const update = (id, set) => getDb().prepare(`UPDATE case_costs SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...Object.values(set), nowIso(), id);
const detail = (c, actor) => require('./view').detail(c, actor);
/** How much of a booking is taken: by other rows, and by payments it already paid that no row stands for. */
function taken(txId, except, booking, row) {
  const n = getDb().prepare('SELECT coalesce(sum(abs(amount_cents)), 0) AS n FROM case_costs WHERE tx_id = ? AND id <> ?').get(txId, except).n;
  const counted = new Set(getDb().prepare('SELECT payment_id FROM case_costs WHERE tx_id = ?').all(txId).map((x) => x.payment_id));
  return n + (booking?.payments || []).filter((p) => !counted.has(p.id) && p.id !== row?.payment_id).reduce((sum, p) => sum + p.amount_cents, 0);
}

function add(ref, input, actor) {
  return tx(() => {
    const c = load(ref, actor);
    const f = fields(input);
    const all = { ...f, case_id: c.id, created_by: actor.email, created_at: nowIso(), updated_at: nowIso() };
    getDb().prepare(`INSERT INTO case_costs (${Object.keys(all).join(', ')}) VALUES (${Object.keys(all).map(() => '?').join(', ')})`).run(...Object.values(all));
    note(c, actor, `Kosten angelegt: ${f.description}, ${euro(f.amount_cents)}`);
    return detail(c, actor);
  });
}

function change(ref, id, input, actor) {
  return tx(() => {
    const c = load(ref, actor); const before = find(c, id);
    const f = fields(input, before);
    const amount = f.amount_cents ?? before.amount_cents;
    if (before.tx_id && (Math.sign(amount) !== Math.sign(before.amount_cents) || taken(before.tx_id, before.id) + Math.abs(amount) > Math.abs(before.tx_cents))) {
      throw fail('Der Betrag passt nicht mehr zur zugeordneten Buchung. Bitte zuerst die Buchung lösen.', 409);
    }
    const set = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== before[k]));
    if (!Object.keys(set).length) return detail(c, actor);
    update(before.id, set);
    note(c, actor, `Kosten geändert: ${f.description ?? before.description}, ${euro(amount)}`);
    return detail(c, actor);
  });
}

function remove(ref, id, actor) {
  return tx(() => {
    const c = load(ref, actor); const before = find(c, id);
    getDb().prepare('DELETE FROM case_costs WHERE id = ?').run(before.id);
    getDb().prepare('UPDATE case_payments SET cost_id = NULL WHERE cost_id = ?').run(before.id);
    note(c, actor, `Kosten entfernt: ${before.description}, ${euro(before.amount_cents)}`);
    return detail(c, actor);
  });
}

/** Bookings of BH Finanzen that could pay this row: same amount or payee, 180 days around the invoice (many bills are paid later than 60 days). Changes nothing. */
async function suggest(ref, id, actor) {
  const c = load(ref, actor); const r = find(c, id);
  const q = new URLSearchParams({ amount_cents: r.amount_cents, around: r.paid_on || r.invoice_on || r.created_at.slice(0, 10), payee: r.issuer_label, days: '180' });
  const found = await apps.get('finance', `/payments/bookings?${q}`, actor);
  const items = found.items.map((b) => ({ ...b, free_cents: Math.abs(b.amount_cents) - taken(b.id, r.id, b, r) })).filter((b) => b.free_cents >= Math.abs(r.amount_cents));
  return { items };
}
/** A person's click: { tx_id } assigns (account and date come from the booking), "" releases. */
async function assign(ref, id, input, actor) {
  const c = load(ref, actor); find(c, id);
  const booking = input.tx_id ? await apps.get('finance', `/payments/bookings/${Number(input.tx_id) || 0}`, actor) : null;
  const out = tx(() => {
    const r = find(c, id);
    if (!booking) {
      update(r.id, { tx_id: null, tx_cents: null, account: '', paid_on: null });
      note(c, actor, `Buchung gelöst: ${r.description}`);
      return detail(c, actor);
    }
    if (Math.sign(booking.amount_cents) !== -Math.sign(r.amount_cents)) throw fail('Ausgabe und Eingang passen nicht zusammen', 409);
    const free = Math.abs(booking.amount_cents) - taken(booking.id, r.id, booking, r);
    if (Math.abs(r.amount_cents) > free) throw fail(`Von dieser Buchung sind nur noch ${euro(Math.max(free, 0))} frei`, 409);
    update(r.id, { tx_id: booking.id, tx_cents: booking.amount_cents, account: booking.account, paid_on: booking.booked_on });
    note(c, actor, `Buchung vom ${booking.booked_on.split('-').reverse().join('.')} zugeordnet: ${r.description}`);
    return detail(c, actor);
  });
  const row = find(c, id); if (!booking || !row.payment_id) return out;
  await require('./payment').settle(row.payment_id, row.amount_cents, booking, actor);
  return detail(load(ref, actor), actor);
}

/** The case a row belongs to, as other apps need it: flat (also from above), trade, company. */
function caseOf(c) {
  const types = require('./types');
  // flat, trade and company often stand on the main case only: the nearest one upwards counts
  const chain = [c];
  for (let p = c; p.parent_id && chain.length < 4; chain.push(p)) p = getDb().prepare('SELECT * FROM cases WHERE id = ?').get(p.parent_id);
  const first = (of) => chain.reduce((hit, x) => hit || of(x), null);
  const units = first((x) => { const u = getDb().prepare("SELECT ref, label FROM case_links WHERE case_id = ? AND kind = 'unit'").all(x.id).map((l) => ({ ...l })); return u.length ? u : null; }) || [];
  const type = types.get(c.type);
  return { number: c.number, title: c.title, type: c.type, type_label: type.label, trade: first((x) => types.get(x.type).subtypes.find((s) => s.key === x.subtype)?.label) || '',
    company: first((x) => JSON.parse(x.fields).company), units };
}

/** ?unit=&from=&to=&type= ; the period looks at the invoice date, else the day it was paid, else the day it was entered. */
function report(filter, viewer) {
  const f = filter || {};
  for (const k of ['from', 'to']) if (f[k] && !isDay(String(f[k]))) throw fail('Datum als JJJJ-MM-TT');
  const vis = visibleSql(viewer, 'c.');
  const day = 'coalesce(k.invoice_on, k.paid_on, substr(k.created_at, 1, 10))';
  const where = [vis.sql]; const args = [...vis.args];
  if (f.type) { where.push('c.type = ?'); args.push(String(f.type)); }
  if (f.from) { where.push(`${day} >= ?`); args.push(String(f.from)); }
  if (f.to) { where.push(`${day} <= ?`); args.push(String(f.to)); }
  const found = getDb().prepare(`SELECT k.* FROM case_costs k JOIN cases c ON c.id = k.case_id WHERE ${where.join(' AND ')} ORDER BY ${day}, k.id`).all(...args);
  const byId = getDb().prepare('SELECT * FROM cases WHERE id = ?');
  const known = new Map();
  const items = found.map(row).map(({ case_id: id, created_by: _by, ...r }) => {
    if (!known.has(id)) { const c = byId.get(id); known.set(id, { case: caseOf(c), ...repairFacts(c) }); }
    return { ...r, ...known.get(id) };
  }).filter((r) => !f.unit || r.case.units.some((u) => u.ref === f.unit));
  return { items, sums: sums(items) };
}

const accounts = (actor) => apps.get('finance', '/payments/accounts', actor);
module.exports = { list, totalOf, sums, add, change, remove, suggest, assign, report, accounts, euro, BEARERS, PAYERS, ALLOCATE };
