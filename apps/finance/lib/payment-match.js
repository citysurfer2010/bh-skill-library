'use strict';
/**
 * Bank match (21.12.2026): an open payment order counts as paid as soon as the account shows the transfer.
 * Same amount out, booked at most 10 days before the invoice date (or the day the order was made) and later, plus one
 * sign it is this invoice: the payee's IBAN, the invoice number or reference in the booking text, or the payee's name.
 * Only a single clear booking counts; each booking pays one order. The account it left is kept as "paid from".
 */
const { getDb } = require('./db');
const iban = require('./iban');

const BY = 'Kontoabgleich';
const token = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9äöüß]+/).filter((w) => w.length >= 4 && !['gmbh', 'mbh', 'praxis', 'stadt', 'verlag'].includes(w));

function evidence(p, t) {
  if (p.iban && t.counterparty_iban && iban.clean(t.counterparty_iban) === p.iban) return 'iban';
  const text = token(`${t.text} ${t.kind}`);
  for (const ref of [p.invoice_no, p.reference]) { const r = token(ref); if (r.length >= 4 && text.includes(r)) return 'reference'; }
  const name = String(t.counterparty || '').toLowerCase();
  return words(p.payee).some((w) => name.includes(w)) ? 'name' : null;
}

/** Marks every order that clearly shows up in the bank as paid. → number of orders marked. */
function matchBank() {
  const db = getDb();
  const open = db.prepare("SELECT * FROM payments WHERE status = 'open' AND amount_cents > 0").all();
  if (!open.length) return 0;
  const used = new Set(db.prepare('SELECT tx_id FROM payments WHERE tx_id IS NOT NULL').all().map((r) => r.tx_id));
  const mark = db.prepare("UPDATE payments SET status = 'paid', paid_on = ?, paid_by = ?, paid_from = ?, tx_id = ?, updated_at = ? WHERE id = ? AND status = 'open'");
  let n = 0;
  for (const p of open) {
    const since = new Date(new Date(`${p.invoice_on || p.created_at.slice(0, 10)}T00:00:00Z`).getTime() - 10 * 86400_000).toISOString().slice(0, 10);
    const hits = db.prepare('SELECT * FROM transactions WHERE amount_cents = ? AND booked_on >= ? ORDER BY booked_on').all(-p.amount_cents, since)
      .filter((t) => !used.has(t.id) && evidence(p, t));
    if (hits.length !== 1) continue;
    const t = hits[0];
    if (mark.run(t.booked_on, BY, t.account, t.id, new Date().toISOString(), p.id).changes) { used.add(t.id); n += 1; }
  }
  return n;
}

module.exports = { matchBank, evidence, BY };
