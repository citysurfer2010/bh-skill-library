'use strict';
/**
 * Bezahlkonto of a payment order (21.12.2026, Matti): always set, the person can change it.
 *  - Property invoice (unit_key): the property account of that flat (scope immobilien, same street and flat number, no deposit account).
 *  - Everything else: the private main account = the household account with the most bookings.
 * The field is payments.paid_from; the bank matching later puts in the account the money really left.
 */
const { getDb } = require('./db');
const { flats } = require('./estate-links');

const norm = (s) => String(s || '').toLowerCase().replace(/stra(ß|ss)e\b/g, 'str').replace(/str\./g, 'str').replace(/[^a-z0-9äöü ]/g, ' ').replace(/\s+/g, ' ').trim();

/** Street with house number of a flat: "10115, Berlin, Musterstraße 3a, WE 27" → "musterstr 3a" */
const streetOf = (address) => norm(String(address || '').split(',')[2] || address);

function forUnit(unitKey) {
  const db = getDb();
  const u = db.prepare('SELECT address, unit FROM estate_units WHERE unit_key = ?').get(String(unitKey));
  if (!u) return null;
  const street = streetOf(u.address); const nums = flats(`${u.unit} ${u.address}`);
  const hits = db.prepare("SELECT name FROM accounts WHERE scope = 'immobilien'").all()
    .filter((a) => norm(a.name).includes(street) && [...flats(a.name.replace(/WE\s*(\d+)[a-z]?/gi, 'WE $1'))].some((n) => nums.has(n.replace(/[a-z]$/i, ''))));
  return hits.length === 1 ? hits[0].name : null;
}

const privateMain = () => getDb().prepare("SELECT a.name FROM accounts a LEFT JOIN transactions t ON t.account = a.name WHERE a.scope = 'haushalt' GROUP BY a.name ORDER BY count(t.id) DESC, a.name LIMIT 1").get()?.name || null;

/**
 * Preselection for a payment of a case, with where it comes from: rent account of the flat, else the account of the last
 * payment to the same payee, else the private main account.
 */
function preselect(p, unitKey) {
  const flat = (p.unit_key || unitKey) && forUnit(p.unit_key || unitKey);
  if (flat) return { account: flat, origin: 'unit' };
  const last = p.payee && getDb().prepare("SELECT paid_from FROM payments WHERE lower(payee) = lower(?) AND id <> ? AND status <> 'cancelled' AND coalesce(paid_from, '') <> '' ORDER BY (status = 'paid') DESC, coalesce(paid_on, created_at) DESC, id DESC LIMIT 1").get(p.payee, p.id);
  if (last && exists(last.paid_from)) return { account: last.paid_from, origin: 'payee' };
  const main = privateMain();
  return { account: main, origin: main ? 'default' : null };
}

/** The account a payment is paid from when nobody chose one. */
const defaultFor = (p) => (p?.unit_key && forUnit(p.unit_key)) || privateMain();

/** Orders without a Bezahlkonto get the default (cheap; runs with the list). */
function fill() {
  const db = getDb();
  const rows = db.prepare('SELECT id, unit_key FROM payments WHERE paid_from IS NULL').all();
  const set = db.prepare('UPDATE payments SET paid_from = ? WHERE id = ? AND paid_from IS NULL');
  for (const r of rows) { const a = defaultFor(r); if (a) set.run(a, r.id); }
  return rows.length;
}

const exists = (name) => !!getDb().prepare('SELECT 1 FROM accounts WHERE name = ?').get(String(name));

module.exports = { preselect, norm, defaultFor, forUnit, privateMain, fill, exists, streetOf };
