'use strict';
/**
 * Payment of a case. The orders live in BH Finanzen; here: who confirmed what, the link to a cost row, and what follows when
 * one is paid. No money is ever moved. The QR code is shown only after a person confirmed payee, IBAN and amount; a tool
 * may prepare but never confirm.
 */
const { getDb, nowIso } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const events = require('./events');
const costs = require('./costs');
const { isDay } = require('./dates');
const { paymentReference } = require('./subject');
const core = require('./payment-core');

const { REASONS, isLinked, fingerprint, records, orderOf, step, follow } = core;

/** Cost rows a payment can settle: of the case, the cases above it and linked ones. */
function candidates(c, actor) {
  const ids = [c.id];
  for (let p = c; p.parent_id && ids.length < 4;) { p = getDb().prepare('SELECT * FROM cases WHERE id = ?').get(p.parent_id); ids.push(p.id); }
  for (const l of require('./links').list(c, actor).filter((x) => x.kind === 'case')) ids.push(load(l.ref, actor).id);
  return getDb().prepare(`SELECT id, description, amount_cents, payment_id FROM case_costs WHERE case_id IN (${ids.map(() => '?').join(', ')}) AND amount_cents > 0 AND (paid_on IS NULL OR payment_id IS NOT NULL) ORDER BY id`)
    .all(...ids).map((r) => ({ ...r }));
}

const answer = (r, order) => ({
  reason: r.reason, reason_label: REASONS[r.reason] || '', payee_ref: r.payee_ref, cost_id: r.cost_id, linked: isLinked(order), order, seen: fingerprint(order),
  confirmed: r.confirmed === fingerprint(order), confirmed_by: r.confirmed === fingerprint(order) ? r.confirmed_by : '',
});

/** Amount and other side of cases from before the payment block, to fill the form. */
function prefill(c) {
  const f = JSON.parse(c.fields);
  return { ...(f.amount ? { amount_cents: f.amount } : {}), ...(f.counterparty ? { payee: f.counterparty } : {}) };
}

/** → all payments in `all`, the current one (first open) also on top. */
async function state(ref, actor) {
  const c = load(ref, actor);
  await core.adopt(c, actor);
  const all = []; const found = [];
  // first drop what is gone, then follow: a dropped order must not hold back "all paid"
  for (const r of records(c)) {
    let order;
    try { order = await orderOf(r, actor); } catch (e) { if (!core.isGone(e)) throw e; }
    if (!order || order.status === 'cancelled') core.drop(c, r); else found.push({ r, order });
  }
  for (const { r, order } of found) {
    follow(c, r, order, actor);
    await core.syncPrivate(c, order, actor);
    all.push(answer(records(c).find((x) => x.finance_id === r.finance_id), order));
  }
  const ids = new Set(all.map((x) => x.order.id));
  const current = all.find((x) => x.order.status === 'open') || all[all.length - 1];
  return {
    reasons: REASONS, costs: candidates(c, actor).filter((x) => !x.payment_id || ids.has(x.payment_id)),
    reference: paymentReference(c.number, c.private ? '' : c.title), prefill: prefill(c), ...current, order: current?.order || null, all,
  };
}

/** The open order meant by finance_id (or the only open one), with what the person last saw. */
async function openOrder(ref, actor, financeId) {
  const c = load(ref, actor);
  const rows = records(c);
  const open = rows.filter((r) => !r.paid_on);
  let r = financeId ? rows.find((x) => x.finance_id === Number(financeId)) : open.length === 1 ? open[0] : null;
  if (!r && !financeId && open.length > 1) throw fail('Mehrere offene Zahlungen: bitte finance_id angeben');
  r = r || (!financeId && rows[rows.length - 1]);
  if (!r) throw fail('Zu diesem Vorgang ist keine Zahlung vorbereitet', 404);
  const order = await orderOf(r, actor);
  follow(c, r, order, actor);
  if (order.status !== 'open') throw fail(order.status === 'paid' ? 'Diese Zahlung ist schon bezahlt' : 'Diese Zahlung ist storniert', 409);
  return { c, r, order };
}

const stillRuns = (c) => { if (c.phase === 'done' || c.phase === 'cancelled') throw fail('Der Vorgang ist abgeschlossen. Zum Bezahlen zuerst wieder öffnen.', 409); };

// Person only (routes/table.js PERSON)
async function confirm(ref, input, actor) {
  const { c, r, order } = await openOrder(ref, actor, input.finance_id);
  stillRuns(c);
  if (order.qr_missing?.length) throw fail(`Es fehlt: ${order.qr_missing.join(', ')}`, 409);
  if (input.seen !== fingerprint(order)) throw fail('Die Angaben haben sich inzwischen geändert, bitte neu prüfen', 409);
  const changed = !!order.warnings?.last_iban;
  if (changed && input.iban_checked !== true) throw fail('Die IBAN weicht ab: bitte erst „IBAN telefonisch bestätigt“ ankreuzen', 409);
  await step(order.id, 'confirm', actor, { confirmed: true });
  getDb().prepare('UPDATE case_payments SET confirmed = ?, confirmed_by = ?, updated_at = ? WHERE case_id = ? AND finance_id = ?').run(input.seen, actor.email, nowIso(), c.id, r.finance_id);
  events.add(c.id, actor, { kind: 'payment', text: `Zahlungsangaben bestätigt: ${costs.euro(order.amount_cents)} an ${order.payee}${changed ? ' (IBAN telefonisch bestätigt)' : ''}` });
  return state(c.number, actor);
}

async function qr(ref, actor, financeId) {
  const { c, r, order } = await openOrder(ref, actor, financeId);
  stillRuns(c);
  if (r.confirmed !== fingerprint(order)) throw fail('Bitte zuerst die Angaben bestätigen', 409);
  if (!order.paid_from) throw fail('Bitte zuerst das Konto wählen, von dem gezahlt wird', 409);
  return { svg: await require('./apps').get('finance', `/payments/orders/${r.finance_id}/qr.svg`, actor) };
}

async function paid(ref, input, actor) {
  const on = String(input.on || '');
  if (!isDay(on)) throw fail('Bitte das Datum der Zahlung angeben');
  const { c, r, order } = await openOrder(ref, actor, input.finance_id);
  if (r.confirmed !== fingerprint(order)) throw fail('Bitte zuerst die Angaben bestätigen', 409);
  follow(c, r, await step(r.finance_id, 'status', actor, { status: 'paid', on, from: input.from || undefined }), actor);
  return state(c.number, actor);
}

async function cancel(ref, input, actor) {
  const { c, r, order } = await openOrder(ref, actor, input.finance_id);
  // a linked invoice stays open in BH Finanzen, the case only lets it go (also the link, else it came back)
  if (isLinked(order)) {
    await step(r.finance_id, 'detach', actor, {});
    getDb().prepare("DELETE FROM case_links WHERE case_id = ? AND kind = 'payment' AND ref = ?").run(c.id, String(r.finance_id));
  } else await step(r.finance_id, 'status', actor, { status: 'cancelled' });
  core.drop(c, r);
  events.add(c.id, actor, { kind: 'payment', text: isLinked(order) ? 'Verknüpfte Zahlung gelöst' : 'Zahlung verworfen' });
  return state(c.number, actor);
}

/** A person assigned the booking to the cost row a payment is for: that payment is paid with it. */
async function settle(financeId, amount, booking, actor) {
  const r = getDb().prepare('SELECT * FROM case_payments WHERE finance_id = ? AND paid_on IS NULL').get(financeId);
  if (!r) return;
  const c = load(r.case_id, actor);
  const order = await orderOf(r, actor);
  if (order.status !== 'open' || order.amount_cents !== amount) return;
  follow(c, r, await step(financeId, 'status', actor, { status: 'paid', on: booking.booked_on, from: booking.account, tx_id: booking.id }), actor);
}

module.exports = { state, confirm, qr, paid, cancel, settle, openOrder, candidates, REASONS };
