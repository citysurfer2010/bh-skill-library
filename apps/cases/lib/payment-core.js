'use strict';
/**
 * What all payment steps share: the records of a case (one order each in BH Finanzen), taking over orders linked earlier,
 * and what follows from their state. An order that is gone or "not to pay" counts as no payment.
 */
const crypto = require('crypto');
const { getDb, nowIso, tx } = require('./db');
const { load } = require('./access');
const types = require('./types');
const events = require('./events');
const apps = require('./apps');
const { euro } = require('./costs');

const REASONS = { credit: 'Auszahlung Guthaben', deposit: 'Kaution', invoice: 'Rechnung', hoa_backpayment: 'Nachzahlung Hausgeld', property_tax: 'Grundsteuer', refund: 'Erstattung', other: 'Sonstiges' };
const de = (iso) => iso.split('-').reverse().join('.');
/** An invoice that was already in BH Finanzen and is only linked to the case. */
const isLinked = (o) => !!o.source && o.source !== 'case';
/** What a person confirms. Any difference means: confirm again. */
const fingerprint = (o) => crypto.createHash('sha256').update(JSON.stringify([o.payee, o.iban, o.bic || '', o.amount_cents, o.reference, o.invoice_no || ''])).digest('hex').slice(0, 32);
const records = (c) => getDb().prepare('SELECT * FROM case_payments WHERE case_id = ? ORDER BY rowid').all(c.id).map((r) => ({ ...r }));
const orderOf = (r, actor) => apps.get('finance', `/payments/orders/${r.finance_id}`, actor);
const step = (id, what, actor, body) => apps.call('finance', 'POST', `/payments/orders/${id}/${what}`, actor, body);
/** Only this answer of BH Finanzen means the order is gone; any other 404 is a disturbance. */
const isGone = (e) => e.status === 404 && e.message === 'Zahlung nicht gefunden';
/** Links BH Finanzen refused (cancelled, deleted, of another case): not money still to pay. Filled whenever a case is read. */
const dead = new Set();

/** The flat of the case or of a case above it. */
function unitOf(c) {
  for (let x = c, n = 0; x && n < 4; x = x.parent_id ? getDb().prepare('SELECT * FROM cases WHERE id = ?').get(x.parent_id) : null, n += 1) {
    const u = getDb().prepare("SELECT ref FROM case_links WHERE case_id = ? AND kind = 'unit' LIMIT 1").get(x.id);
    if (u) return u.ref;
  }
  return '';
}

const insert = (c, financeId, reason) => getDb().prepare('INSERT OR IGNORE INTO case_payments (case_id, finance_id, reason, updated_at) VALUES (?, ?, ?, ?)').run(c.id, financeId, reason, nowIso());

/** Orders that were only linked to a case (of any type) become its payments, unconfirmed. */
async function adopt(c, actor) {
  const reason = types.get(c.type).extra.payment?.reason || 'invoice';
  const have = new Set(records(c).map((r) => r.finance_id));
  const links = getDb().prepare("SELECT ref FROM case_links WHERE case_id = ? AND kind = 'payment' ORDER BY id").all(c.id);
  for (const { ref } of links) {
    if (have.has(Number(ref))) continue;
    let order;
    try { order = await step(Number(ref), 'attach', actor, { source_ref: c.number, unit_hint: unitOf(c) }); } catch (e) {
      // deleted, cancelled or belonging elsewhere: it stays a plain link
      if ([400, 409].includes(e.status) || isGone(e)) { dead.add(`${c.id}:${Number(ref)}`); continue; }
      throw e;
    }
    dead.delete(`${c.id}:${order.id}`);
    tx(() => {
      insert(c, order.id, reason);
      events.add(c.id, actor, { kind: 'payment', text: `Verknüpfte Zahlung übernommen: ${order.amount_cents ? euro(order.amount_cents) : 'ohne Betrag'} an ${order.payee || 'ohne Empfänger'}` });
    });
  }
}

function drop(c, r) {
  tx(() => {
    getDb().prepare('DELETE FROM case_payments WHERE case_id = ? AND finance_id = ?').run(c.id, r.finance_id);
    getDb().prepare('UPDATE case_costs SET payment_id = NULL WHERE payment_id = ? AND paid_on IS NULL').run(r.finance_id);
  });
}

/** The status a type names for a step of the payment; a rule of the type that forbids it leaves the status as it is. */
function move(number, status, actor) {
  const c = load(number, actor);
  if (c.status === status || c.phase === 'done' || c.phase === 'cancelled') return;
  try { require('./case-update').update(number, { version: c.version, status }, actor); } catch (e) {
    if (!e.status) throw e;
    console.error(`[cases] Status ${number} -> ${status}: ${e.status} ${e.message}`.slice(0, 300));
    events.add(c.id, actor, { kind: 'payment', text: `Status nicht automatisch geändert: ${e.message}`.slice(0, 300) });
  }
}

/** Paid (also by the bank match) → cost row and case status follow; opened again → the row is open again. */
function follow(c, r, order, actor) {
  const paidOn = order.status === 'paid' ? order.paid_on : null;
  if (paidOn === r.paid_on) return;
  tx(() => {
    getDb().prepare('UPDATE case_payments SET paid_on = ?, updated_at = ? WHERE case_id = ? AND finance_id = ?').run(paidOn, nowIso(), c.id, r.finance_id);
    getDb().prepare('UPDATE case_costs SET paid_on = ?, account = ?, updated_at = ? WHERE payment_id = ?').run(paidOn, paidOn ? order.paid_from || '' : '', nowIso(), r.finance_id);
    events.add(c.id, actor, { kind: 'payment', text: paidOn ? `Zahlung als bezahlt erkannt: ${euro(order.amount_cents)} am ${de(paidOn)}${order.paid_from ? ` von Konto ${order.paid_from}` : ''}${order.paid_from_planned ? ` (vorgesehen war ${order.paid_from_planned})` : ''}` : 'Zahlung in BH Finanzen wieder geöffnet' });
  });
  // done only when every payment of the case is paid
  const to = types.get(c.type).extra.payment?.paid_status;
  if (paidOn && to && records(c).every((x) => x.paid_on)) move(c.number, to, actor);
}

/** BH Finanzen shows the payment of a private case only to who made it. */
async function syncPrivate(c, order, actor) {
  const want = c.private ? c.created_by : null;
  if ((order.private_to || null) !== want) await step(order.id, 'private', actor, { email: want || '' });
}

module.exports = { REASONS, isGone, dead, isLinked, fingerprint, records, orderOf, step, unitOf, insert, adopt, drop, move, follow, syncPrivate };
