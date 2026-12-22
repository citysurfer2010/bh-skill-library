'use strict';
/**
 * For a payment prepared in BH Vorgänge: payee and IBAN as in earlier bookings, and open invoices that could be linked
 * instead of a second order. Only suggestions; a person confirms in BH Vorgänge.
 */
const { getDb } = require('./db');

const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9äöüß]+/).filter((w) => w.length >= 4 && !['gmbh', 'firma', 'straße', 'strasse'].includes(w));
/** Without a named payee: what the booking must say for a reason, besides the street of the flat. */
const BY_REASON = { hoa_backpayment: /\bweg\b|hausgeld|wohngeld/i, property_tax: /grundsteuer|grundbesitzabgaben/i };

/** The last booking to each IBAN, newest first. */
function payees({ payee, unit, reason }) {
  const named = words(payee);
  const street = words((getDb().prepare('SELECT address FROM estate_units WHERE unit_key = ?').get(String(unit || '')) || {}).address);
  if (!named.length && !(BY_REASON[reason] && street.length)) return [];
  const rows = getDb().prepare("SELECT booked_on, amount_cents, counterparty, text, counterparty_iban AS iban FROM transactions WHERE amount_cents < 0 AND coalesce(counterparty_iban, '') <> '' ORDER BY booked_on DESC, id DESC LIMIT 20000").all();
  const fits = (r) => {
    const who = r.counterparty.toLowerCase(); const all = `${who} ${String(r.text).toLowerCase()}`;
    return named.length ? named.every((w) => who.includes(w)) : BY_REASON[reason].test(all) && street.some((w) => all.includes(w));
  };
  const seen = new Map();
  for (const r of rows) if (!seen.has(r.iban) && fits(r)) seen.set(r.iban, { payee: r.counterparty, iban: r.iban, booked_on: r.booked_on, amount_cents: -r.amount_cents });
  return [...seen.values()].slice(0, 3);
}

/** Open invoices not yet belonging to a case; "same" = same IBAN and same amount. */
function open({ iban, amount_cents: amount }, known) {
  const ibans = new Set([String(iban || '').replace(/\s+/g, '').toUpperCase(), ...known.map((p) => p.iban)].filter(Boolean));
  const rows = getDb().prepare("SELECT id, payee, iban, amount_cents, reference, due_on FROM payments WHERE status = 'open' AND source <> 'case' AND case_ref IS NULL AND private_to IS NULL ORDER BY id DESC LIMIT 100").all();
  return rows.map((r) => ({ ...r, same: r.amount_cents === Number(amount) && ibans.has(r.iban) })).sort((a, b) => b.same - a.same).slice(0, 30);
}

function suggestions(query) {
  const found = payees(query);
  return { payees: found, open: open(query, query.iban ? [] : found) };
}

module.exports = { suggestions };
