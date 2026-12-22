'use strict';
/**
 * Bank match (21.12.2026): an open payment order counts as paid as soon as the account shows the transfer. Same amount out,
 * plus one sign it is this payment: the payee's IBAN, the invoice number or reference in the booking text, or the payee's name.
 * Never a guess and never a booking twice:
 *  - a case number (V…) in the booking text decides; another payment's number excludes it,
 *  - a payment of a case only takes bookings from the day it was made; a normal invoice also earlier ones (10 days before
 *    the invoice date), but then the invoice number has to stand in the booking,
 *  - a booking before that without the number (10 days back) never closes it, but gives the hint,
 *  - several payments fitting one booking, or a case payment nobody confirmed: only the hint "Passende Buchung gefunden",
 *  - payments marked paid by hand get their booking first.
 * The account the money left is kept as "paid from".
 */
const { getDb } = require('./db');
const iban = require('./iban');

const BY = 'Kontoabgleich';
const token = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9äöüß]/g, '');
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9äöüß]+/).filter((w) => w.length >= 4 && !['gmbh', 'mbh', 'praxis', 'stadt', 'verlag'].includes(w));
const caseOf = (p) => (p.source === 'case' ? p.source_ref : p.case_ref) || '';
const caseNumbers = (t) => (`${t.text} ${t.kind}`.match(/\bV\d{6,}\b/gi) || []).map((x) => x.toUpperCase());
const day = (s) => String(s || '').slice(0, 10);
const shift = (d, days) => new Date(Date.parse(`${day(d)}T00:00:00Z`) + days * 86400_000).toISOString().slice(0, 10);
const mentions = (value, t) => { const r = token(value); return r.length >= 4 && token(`${t.text} ${t.kind}`).includes(r); };

function evidence(p, t) {
  if (p.iban && t.counterparty_iban && iban.clean(t.counterparty_iban) === p.iban) return 'iban';
  if (mentions(p.invoice_no, t) || mentions(p.reference, t)) return 'reference';
  const name = String(t.counterparty || '').toLowerCase();
  return words(p.payee).some((w) => name.includes(w)) ? 'name' : null;
}

/** → 2 the number or reference names this payment, 1 another sign fits, 0 not this one. */
function fit(p, t, known) {
  const numbers = caseNumbers(t); const own = caseOf(p);
  if (own && numbers.includes(own)) return 2;
  if (numbers.length && (p.source === 'case' || numbers.some((n) => known.has(n)))) return 0;
  if (mentions(p.invoice_no, t) || mentions(p.reference, t)) return 2;
  return evidence(p, t) ? 1 : 0;
}

const bookingsFor = (p, from, to = '9999') => getDb().prepare('SELECT * FROM transactions WHERE amount_cents = ? AND booked_on >= ? AND booked_on <= ? ORDER BY booked_on').all(-p.amount_cents, from, to);

/** Marked by hand: connected with its booking, so that booking pays nothing else. */
function connectPaid(used, known) {
  const db = getDb();
  const set = db.prepare("UPDATE payments SET tx_id = ?, paid_from = ?, paid_from_origin = CASE WHEN paid_from <> ? THEN 'bank' ELSE paid_from_origin END, paid_from_planned = CASE WHEN paid_from <> ? THEN paid_from END WHERE id = ?");
  for (const p of db.prepare("SELECT * FROM payments WHERE status = 'paid' AND tx_id IS NULL AND amount_cents > 0 AND paid_on IS NOT NULL").all()) {
    const hits = bookingsFor(p, shift(p.paid_on, -5), shift(p.paid_on, 10)).filter((t) => !used.has(t.id) && fit(p, t, known));
    if (hits.length !== 1) continue;
    set.run(hits[0].id, hits[0].account, hits[0].account, hits[0].account, p.id);
    used.add(hits[0].id);
  }
}

/** Open payment → { hits: the bookings that may pay it (the ones naming it, if any), earlier: day of one that only hints }. */
function candidates(p, used, known) {
  const made = day(p.created_at);
  const near = shift(p.invoice_on || made, -10);
  const free = bookingsFor(p, p.source === 'case' && near > shift(made, -10) ? shift(made, -10) : near).filter((t) => !used.has(t.id))
    .map((t) => ({ t, score: fit(p, t, known) })).filter((h) => h.score);
  const counts = ({ t }) => t.booked_on >= made || (p.source !== 'case' && mentions(p.invoice_no, t));
  const hits = free.filter(counts);
  const best = Math.max(0, ...hits.map((h) => h.score));
  return { hits: hits.filter((h) => h.score === best), earlier: free.find((h) => !counts(h))?.t.booked_on || null };
}

/** Marks every order that clearly shows up in the bank as paid. → number of orders marked. */
function matchBank() {
  const db = getDb();
  const used = new Set(db.prepare('SELECT tx_id FROM payments WHERE tx_id IS NOT NULL').all().map((r) => r.tx_id));
  const known = new Set(db.prepare("SELECT CASE WHEN source = 'case' THEN source_ref ELSE case_ref END AS n FROM payments WHERE source = 'case' OR case_ref IS NOT NULL").all().map((r) => r.n));
  connectPaid(used, known);
  const open = db.prepare("SELECT * FROM payments WHERE status = 'open' AND amount_cents > 0").all().map((p) => ({ p, ...candidates(p, used, known) }));
  const claims = new Map(); // booking → best score and how many payments have it
  for (const { hits } of open) for (const { t, score } of hits) {
    const c = claims.get(t.id) || { score: 0, n: 0 };
    claims.set(t.id, score > c.score ? { score, n: 1 } : { score: c.score, n: c.n + (score === c.score ? 1 : 0) });
  }
  const mark = db.prepare("UPDATE payments SET status = 'paid', paid_on = ?, paid_by = ?, paid_from = ?, paid_from_origin = CASE WHEN paid_from <> ? THEN 'bank' ELSE paid_from_origin END, paid_from_planned = CASE WHEN paid_from <> ? THEN paid_from END, tx_id = ?, match_hint = NULL, updated_at = ? WHERE id = ? AND status = 'open'");
  const hint = db.prepare('UPDATE payments SET match_hint = ? WHERE id = ?');
  let n = 0;
  for (const { p, hits, earlier } of open) {
    const mine = hits.filter(({ t, score }) => claims.get(t.id).score === score);
    const clear = mine.length === 1 && claims.get(mine[0].t.id).n === 1 && (p.source !== 'case' || p.confirmed);
    if (!clear) { const seen = mine[0]?.t.booked_on || earlier; if (seen !== p.match_hint) hint.run(seen, p.id); continue; }
    const { t } = mine[0];
    if (mark.run(t.booked_on, BY, t.account, t.account, t.account, t.id, new Date().toISOString(), p.id).changes) { used.add(t.id); n += 1; }
  }
  return n;
}

module.exports = { matchBank, evidence, BY };
