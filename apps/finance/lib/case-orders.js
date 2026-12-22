'use strict';
/**
 * What BH Vorgänge asks for (26.12.14): bookings to match its costs against, and one payment order per case
 * (source "case", source_ref = case number). The order lives here like every other; the case only shows it.
 */
const { getDb } = require('./db');
const payments = require('./payments');
const payAccount = require('./pay-account');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const BOOKING = "id, booked_on, amount_cents, account, counterparty, substr(text, 1, 160) AS text";
/** With the payments the booking already paid: that money is not free for a cost row. */
const used = (r) => ({ ...r, payments: getDb().prepare('SELECT id, amount_cents FROM payments WHERE tx_id = ?').all(r.id).map((p) => ({ ...p })) });
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9äöüß]+/).filter((w) => w.length >= 4 && !['gmbh', 'firma'].includes(w));

/** amount_cents = the cost (positive: money went out). Equal amounts first, then larger ones to the same payee. */
function bookings({ amount_cents: amount, around, payee, days = 60 }) {
  const cents = Number(amount);
  if (!Number.isInteger(cents) || !cents || !DAY.test(around || '')) throw fail('amount_cents und around (JJJJ-MM-TT) angeben');
  const at = (n) => new Date(Date.parse(`${around}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  const want = -cents;
  const span = Math.min(Math.max(Number(days) || 60, 1), 200);
  const rows = getDb().prepare(`SELECT ${BOOKING} FROM transactions WHERE abs(amount_cents) >= ? AND (amount_cents > 0) = ? AND booked_on BETWEEN ? AND ? ORDER BY booked_on DESC LIMIT 2000`)
    .all(Math.abs(cents), want > 0 ? 1 : 0, at(-span), at(span));
  const named = (r) => words(payee).some((w) => String(r.counterparty).toLowerCase().includes(w));
  const rank = (r) => (r.amount_cents === want ? 0 : 2) + (named(r) ? 0 : 1);
  return { items: rows.filter((r) => r.amount_cents === want || named(r)).sort((a, b) => rank(a) - rank(b)).slice(0, 30).map((r) => used({ ...r })) };
}

function booking(id) {
  const r = getDb().prepare(`SELECT ${BOOKING} FROM transactions WHERE id = ?`).get(Number(id) || 0);
  if (!r) throw fail('Buchung nicht gefunden', 404);
  return used({ ...r });
}

const accounts = () => ({ items: getDb().prepare('SELECT name FROM accounts UNION SELECT DISTINCT account FROM transactions ORDER BY 1').all().map((r) => r.name) });

/** Signs a person should look at before paying. */
function warnings(p) {
  const db = getDb();
  const out = {};
  if (p.payee && p.iban) {
    const last = db.prepare("SELECT iban FROM payments WHERE lower(payee) = lower(?) AND iban <> '' AND status <> 'cancelled' AND id < ? ORDER BY coalesce(paid_on, created_at) DESC, id DESC LIMIT 1").get(p.payee, p.id);
    if (last && last.iban !== p.iban) out.last_iban = last.iban;
  }
  if (p.iban && p.amount_cents) {
    const since = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);
    const same = db.prepare("SELECT id, source, source_ref, status, paid_on, substr(created_at, 1, 10) AS created_on FROM payments WHERE iban = ? AND amount_cents = ? AND id <> ? AND status <> 'cancelled' AND coalesce(paid_on, substr(created_at, 1, 10)) >= ? AND (private_to IS NULL OR private_to = ?) ORDER BY id DESC LIMIT 1")
      .get(p.iban, p.amount_cents, p.id, since, p.private_to || '');
    if (same) out.same_as = { ...same };
  }
  return out;
}

/** Sets the Bezahlkonto by preselection; only the account, nothing else of the payment. */
function preselect(id, unit) {
  const { account, origin } = payAccount.preselect(payments.get(id), unit);
  if (account) getDb().prepare('UPDATE payments SET paid_from = ?, paid_from_origin = ?, paid_from_planned = NULL WHERE id = ?').run(account, origin, Number(id));
}

/** A person (or tool) changes the account of an open payment, also of a linked invoice. */
function setAccount(id, name) {
  if (get(id).status !== 'open') throw fail('Schon bezahlt oder storniert: zum Korrigieren in BH Finanzen wieder öffnen', 409);
  if (!name || !payAccount.exists(name)) throw fail('Konto unbekannt');
  getDb().prepare('UPDATE payments SET paid_from = ?, paid_from_origin = NULL, updated_at = ? WHERE id = ?').run(String(name), new Date().toISOString(), Number(id));
  return get(id);
}

/** → the accounts of several orders of cases, for the list in BH Vorgänge. */
function accountsOf(ids) {
  const wanted = String(ids || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 500);
  if (!wanted.length) return { items: [] };
  const rows = getDb().prepare(`SELECT id, paid_from FROM payments WHERE id IN (${wanted.map(() => '?').join(', ')}) AND (source = 'case' OR case_ref IS NOT NULL) ORDER BY id`).all(...wanted);
  return { items: rows.map((r) => ({ ...r })) };
}

/** → the order of a case (made for it or linked to it); anything else in the payments is not reachable this way. */
function get(id) {
  require('./payment-match').matchBank();
  const p = payments.get(id);
  if (!p || (p.source !== 'case' && !p.case_ref)) throw fail('Zahlung nicht gefunden', 404);
  // bank and IBAN of the account, as far as it is connected: the person picks it in the banking app
  const bank = p.paid_from && getDb().prepare('SELECT aspsp, iban FROM bank_accounts WHERE label = ?').get(p.paid_from);
  return bank ? { ...p, paid_from_bank: bank.aspsp, paid_from_iban: bank.iban } : p;
}

function create(input, by) {
  const ref = String(input.source_ref || '');
  if (!/^V\d{6,}$/.test(ref)) throw fail('source_ref: Vorgangsnummer');
  const out = payments.create({ ...input, source: 'case', source_ref: ref, source_title: String(input.title || `Vorgang ${ref}`), source_url: '' }, by);
  if (out.duplicate && payments.get(out.id).source !== 'case') throw fail('Diese Rechnung steht schon unter Zahlungen in BH Finanzen', 409);
  if (!out.duplicate) {
    if (input.paid_from) getDb().prepare('UPDATE payments SET paid_from_origin = NULL WHERE id = ?').run(out.id);
    else preselect(out.id, input.unit_hint);
  }
  return { order: get(out.id), duplicate: out.duplicate };
}

function change(id, input) {
  const p = get(id);
  if (p.source !== 'case') throw fail('Eine verknüpfte Rechnung wird in BH Finanzen geändert', 409);
  if (p.status !== 'open') throw fail('Nur offene Zahlungen lassen sich ändern', 409);
  payments.update(Number(id), input);
  if (input.paid_from) getDb().prepare('UPDATE payments SET paid_from_origin = NULL WHERE id = ?').run(Number(id));
  // another payee may mean another account, unless a person chose it
  else if (p.paid_from_origin && input.payee !== undefined && input.payee !== p.payee) preselect(id, input.unit_hint);
  return get(id);
}

function setStatus(id, input, by) {
  get(id);
  payments.setStatus(Number(id), String(input.status || ''), { on: input.on, by, from: input.from });
  // paid through a booking a person assigned to the cost row: that booking is used now
  const tx = Number(input.tx_id) || 0;
  if (tx && input.status === 'paid' && !getDb().prepare('SELECT 1 FROM payments WHERE tx_id = ?').get(tx)) getDb().prepare('UPDATE payments SET tx_id = ? WHERE id = ?').run(tx, Number(id));
  return payments.get(id);
}

/** A person confirmed (or no longer) payee, IBAN and amount: only then the bank match may mark it paid. */
function setConfirmed(id, yes) {
  get(id);
  getDb().prepare('UPDATE payments SET confirmed = ? WHERE id = ?').run(yes ? 1 : 0, Number(id));
  return get(id);
}

/** The case is private: only its creator sees the payment here. '' = not private. */
function setPrivate(id, email) {
  get(id);
  getDb().prepare('UPDATE payments SET private_to = ? WHERE id = ?').run(String(email || '') || null, Number(id));
  return get(id);
}

/** Links an invoice that is already in the payments (open, or paid before) to a case, instead of a second order. */
function attach(id, ref, unit) {
  if (!/^V\d{6,}$/.test(String(ref || ''))) throw fail('source_ref: Vorgangsnummer');
  const p = payments.get(id);
  if (!p || p.source === 'case' || p.status === 'cancelled') throw fail('Diese Zahlung lässt sich nicht verknüpfen', 409);
  if (p.case_ref && p.case_ref !== ref) throw fail(`Diese Zahlung gehört schon zu ${p.case_ref}`, 409);
  getDb().prepare('UPDATE payments SET case_ref = ? WHERE id = ?').run(ref, p.id);
  // an account a person chose on the invoice stays
  if (p.status === 'open' && (!p.paid_from || p.paid_from === payAccount.defaultFor(p))) preselect(p.id, unit);
  return get(p.id);
}

function detach(id) {
  const p = get(id);
  if (p.source === 'case') throw fail('Diese Zahlung wurde für den Vorgang angelegt', 409);
  getDb().prepare('UPDATE payments SET case_ref = NULL, private_to = NULL, confirmed = 0 WHERE id = ?').run(p.id);
  return payments.get(p.id);
}

module.exports = { bookings, booking, accounts, warnings, get, create, change, setStatus, attach, detach, setAccount, accountsOf, setConfirmed, setPrivate };
