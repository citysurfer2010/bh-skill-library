'use strict';
/**
 * Fewer clicks for a payment: payee and IBAN as in the last booking to them (BH Finanzen), and an invoice that is already
 * there gets linked to the case instead of a second order. Both only prepare; a person still confirms.
 */
const { getDb, tx } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const types = require('./types');
const events = require('./events');
const apps = require('./apps');
const costs = require('./costs');
const payment = require('./payment');
const core = require('./payment-core');

async function suggestions(ref, query, actor) {
  const c = load(ref, actor);
  const q = new URLSearchParams();
  for (const k of ['payee', 'iban', 'reason', 'amount_cents']) if (query[k]) q.set(k, String(query[k]));
  if (!q.has('reason')) q.set('reason', core.records(c)[0]?.reason || types.get(c.type).extra.payment?.reason || 'other');
  const unit = core.unitOf(c);
  if (unit) q.set('unit', unit);
  return apps.get('finance', `/payments/suggestions?${q}`, actor);
}

async function link(ref, input, actor) {
  const c = load(ref, actor);
  const id = Number(input.finance_id);
  if (!Number.isInteger(id) || id < 1) throw fail('finance_id: Nummer der offenen Zahlung in BH Finanzen');
  const reason = input.reason || types.get(c.type).extra.payment?.reason || 'invoice';
  if (!core.REASONS[reason]) throw fail(`Grund: ${Object.keys(core.REASONS).join(', ')}`);
  await payment.state(c.number, actor);
  if (core.records(c).some((r) => !r.paid_on)) throw fail('Der Vorgang hat schon eine offene Zahlung', 409);
  const order = await apps.call('finance', 'POST', `/payments/orders/${id}/attach`, actor, { source_ref: c.number, unit_hint: core.unitOf(c) });
  tx(() => {
    core.insert(c, order.id, reason);
    events.add(c.id, actor, { kind: 'payment', text: `Vorhandene Zahlung verknüpft: ${order.amount_cents ? costs.euro(order.amount_cents) : 'ohne Betrag'} an ${order.payee || 'ohne Empfänger'}` });
  });
  const approval = types.get(c.type).extra.payment?.approval_status;
  if (approval) core.move(c.number, approval, actor);
  return payment.state(c.number, actor);
}

/** Which account is paid from. Payee, IBAN and amount stay, so the confirmation stays too. */
async function account(ref, input, actor) {
  load(ref, actor);
  const name = String(input.paid_from || '').trim();
  if (!name) throw fail('paid_from: Konto aus der Liste der Konten');
  const { c, r, order } = await payment.openOrder(ref, actor, input.finance_id);
  if (order.paid_from === name) return payment.state(c.number, actor);
  await apps.call('finance', 'POST', `/payments/orders/${r.finance_id}/account`, actor, { paid_from: name });
  events.add(c.id, actor, { kind: 'payment', text: `Zahlen von: ${name}${order.paid_from ? ` (vorher ${order.paid_from})` : ''}` });
  return payment.state(c.number, actor);
}

/** The list of cases with the account of each payment ("Zahlen von"); without BH Finanzen the column stays empty. */
async function withAccounts(result, actor) {
  const find = getDb().prepare('SELECT finance_id FROM case_payments p JOIN cases c ON c.id = p.case_id WHERE c.number = ? ORDER BY p.paid_on IS NOT NULL, p.rowid LIMIT 1');
  const ids = result.items.map((x) => [x, find.get(x.number)?.finance_id]).filter(([, id]) => id);
  if (!ids.length) return result;
  try {
    const found = await apps.get('finance', `/payments/order-accounts?ids=${ids.map(([, id]) => id).join(',')}`, actor);
    const by = new Map(found.items.map((x) => [x.id, x.paid_from]));
    for (const [item, id] of ids) item.pay_from = by.get(id) || '';
  } catch (e) { if (!e.status) throw e; }
  return result;
}

/** After a change of a case, and before closing: reads its payments and those below (takes linked ones over, drops gone ones, syncs "private"). */
async function syncPrivacy(number, actor) {
  const c = load(number, actor);
  const linked = getDb().prepare("SELECT 1 FROM case_links WHERE case_id = ? AND kind = 'payment'");
  for (const x of [c, ...require('./tree').descendants(c.id)]) {
    if (!core.records(x).length && !linked.get(x.id)) continue;
    try { await payment.state(x.number, actor); } catch (e) {
      if (!e.status) throw e;
      console.error(`[cases] Zahlung ${x.number}: ${e.status} ${e.message}`.slice(0, 300));
    }
  }
}

module.exports = { suggestions, link, account, withAccounts, syncPrivacy };
