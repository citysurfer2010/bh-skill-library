'use strict';
/**
 * The repair costs live in BH Vorgänge; here they are only read.
 * GET /api/external/costs?unit=<finance key>&from=&to=&type=damage of BH Vorgänge answers { items: [{ id, description,
 * amount_cents (negative = reimbursement), invoice_on, paid_on, paid_by ('owner' = us), tx_id (booking), bearer, issuer_ref,
 * issuer_label, document_ref, case: { number, trade, units } }] }. It does not say work_kind, frequent_use, location or the day
 * of the work yet; what is missing is said, never guessed.
 */
const { all } = require('./db');
const apps = require('./apps');

/** The units of an agreement that count in a period. */
const unitsIn = (a, period) => all(`SELECT u.id, u.number, u.unit_no, u.kind, u.finance_unit_key AS key FROM agreement_unit au JOIN unit u ON u.id = au.unit
  WHERE au.agreement = ? AND au.archived_at IS NULL AND (au.valid_from IS NULL OR au.valid_from <= ?) AND (au.valid_to IS NULL OR au.valid_to >= ?) ORDER BY au.id`, a.id, period.to, period.from);

/** A cost row of BH Vorgänge in the words used here. */
const costRow = (r) => ({ id: r.id, case: r.case?.number || null, trade: r.case?.trade || '', description: r.description, amount_cents: r.amount_cents, done_on: r.done_on || null, invoice_date: r.invoice_on || null,
  supplier_ref: r.issuer_ref || '', supplier_label: r.issuer_label || '', document_ref: r.document_ref || null, paid_by: r.paid_by, paid_on: r.paid_on, booking_ref: r.tx_id || null, cost_bearer: r.bearer,
  work_kind: r.work_kind, location: r.location, frequent_use: r.frequent_use });

/** The repair costs of the units in a period → { status: 'ok' | 'unavailable', message, items }. "Not asked" is never "none". */
async function fetchCosts(a, period, user) {
  const units = unitsIn(a, period);
  const unmatched = units.filter((u) => !u.key && ['flat', 'commercial'].includes(u.kind));
  const matched = units.filter((u) => u.key);
  const unavailable = (message) => ({ status: 'unavailable', message, items: [] });
  if (!matched.length || unmatched.length) return unavailable(`${(unmatched[0] || units[0])?.unit_no || 'Die Einheit'} ist nicht mit Finanzen verbunden.`);
  const items = [];
  try {
    for (const u of matched) {
      const out = await apps.get('cases', `/costs?unit=${encodeURIComponent(u.key)}&from=${period.from}&to=${period.to}&type=damage`, user);
      if (!Array.isArray(out.items)) return unavailable('BH Vorgänge antwortet nicht wie erwartet.');
      items.push(...out.items.map((item) => ({ ...costRow(item), unit: u })));
    }
  } catch (e) { return unavailable(e.message); }
  return { status: 'ok', message: '', items };
}

module.exports = { fetchCosts };
