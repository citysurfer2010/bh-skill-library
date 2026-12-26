'use strict';
/** One part of a payment: to a tenancy (rent), as a note to the deposit, as not rent, linked to a payment by hand, or as returned. */
const { one } = require('./db');
const { euro } = require('./format');
const { fail } = require('./errors');
const { KINDS, idOf, agreementOf, insert, stamp, itemOf, refOf, countsFrom, requireSetUp } = require('./ledger-common');
const f = require('./ledger-input');

const TARGETS = ['rent', 'deposit', 'not_rent', 'link', 'return'];
const taken = (paymentId) => one('SELECT coalesce(sum(amount_cents), 0) AS s FROM ledger_share WHERE payment = ? AND released_at IS NULL', paymentId).s;
const rest = (p) => Math.abs(p.amount_cents) - taken(p.id);

/** part: { target, agreement, amount_cents, month, kind, item, reason, payment (link: the payment by hand, return: the incoming one) } */
function put(payment, part, how, actor) {
  const target = String(part.target || 'rent');
  if (!TARGETS.includes(target)) throw fail(`Ziel ist ${TARGETS.join(', ')}`);
  const open = rest(payment);
  const amount = f.cents(part.amount_cents, 'Betrag', { optional: true }) ?? open;
  if (amount <= 0 || amount > open) throw fail(`Von dieser Zahlung sind noch ${euro(open)} frei`, 409);
  const row = { payment: payment.id, target, amount_cents: amount, how, reason: f.words(part.reason) };
  let a = null;
  if (target === 'rent' || target === 'deposit') {
    a = typeof part.agreement === 'object' ? part.agreement : agreementOf(part.agreement, { write: true });
    row.agreement = a.id;
  }
  if (target === 'not_rent' && !row.reason) throw fail('Grund: fehlt');
  if (target === 'rent') {
    requireSetUp(a);
    if (payment.booked_on < countsFrom(a)) throw fail('Die Zahlung liegt vor dem Buchungsbeginn dieses Kontos und steckt im Anfangssaldo', 409);
    if (f.given(part.item)) {
      const item = itemOf(a, part.item);
      if (item.amount_cents <= 0) throw fail('Eine Zahlung geht nur auf eine Forderung');
      row.item_slot = refOf(item);
    }
    if (f.given(part.month)) row.month = f.month(part.month, 'Monat');
    if (f.given(part.kind)) {
      if (!Object.hasOwn(KINDS, part.kind)) throw fail('Zweck: unbekannte Art');
      row.kind = part.kind;
    }
  }
  if (target === 'link') {
    const other = one("SELECT * FROM ledger_payment WHERE id = ? AND source = 'manual' AND cancelled_at IS NULL", idOf('payment', part.payment));
    if (!other || other.method === 'cash' || Math.sign(other.amount_cents) !== Math.sign(payment.amount_cents)) throw fail('Verknüpfen geht mit einer Plattformzahlung oder Überweisung von Hand in derselben Richtung', 409);
    const linked = one("SELECT coalesce(sum(amount_cents), 0) AS s FROM ledger_share WHERE linked = ? AND target = 'link' AND released_at IS NULL", other.id).s;
    if (linked + amount > Math.abs(other.amount_cents) - other.fee_cents) throw fail(`Mehr als die Zahlung ohne Gebühr (${euro(Math.abs(other.amount_cents) - other.fee_cents)}) lässt sich nicht verknüpfen`, 409);
    row.linked = other.id;
  }
  if (target === 'return') {
    // money only counts as returned against the booking that brought it back, and with a reason
    if (!row.reason) throw fail('Grund: fehlt');
    if (!f.given(part.payment)) throw fail('Gegenbuchung: die zugehörige Zahlung (ZB-…) angeben');
    const other = one('SELECT * FROM ledger_payment WHERE id = ? AND cancelled_at IS NULL', idOf('payment', part.payment));
    if (!other || Math.sign(other.amount_cents) === Math.sign(payment.amount_cents)) throw fail('Die Gegenbuchung ist eine Zahlung in der Gegenrichtung', 409);
    if (amount > Math.abs(other.amount_cents)) throw fail(`Mehr als die Gegenbuchung (${euro(Math.abs(other.amount_cents))}) kann nicht zurückgegangen sein`, 409);
    row.linked = other.id;
  }
  return insert('ledger_share', { ...row, ...stamp(actor) });
}

module.exports = { put, rest, TARGETS };
