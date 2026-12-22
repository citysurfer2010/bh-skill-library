'use strict';
/** Prepare or change the one order a case made itself in BH Finanzen. Linked invoices are changed there. */
const { getDb, nowIso, tx } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const types = require('./types');
const events = require('./events');
const apps = require('./apps');
const costs = require('./costs');
const { isDay } = require('./dates');
const { paymentReference } = require('./subject');
const core = require('./payment-core');
const payment = require('./payment');

const same = (a, b) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();

/** Fields for BH Finanzen out of the input; the reference always starts with the case number. */
async function fieldsOf(c, input, before, actor) {
  const out = {};
  let ref = before?.payee_ref || '';
  if (input.payee !== undefined) {
    const v = typeof input.payee === 'string' ? { label: input.payee } : input.payee || {};
    ref = String(v.ref || '');
    if (ref && !/^C\d{6}$/.test(ref)) throw fail('Empfänger: Kontaktnummer wie C000001');
    const contact = ref ? await apps.get('contacts', `/contacts/${ref}`, actor) : null;
    out.payee = String(contact?.name || v.label || '').trim().slice(0, 140);
    if (contact?.iban && input.iban === undefined) Object.assign(out, { iban: contact.iban, bic: contact.bic || '' });
  }
  for (const k of ['iban', 'bic', 'due_on', 'amount_cents']) if (input[k] !== undefined) out[k] = input[k];
  // empty = not chosen: BH Finanzen preselects (flat, payee, default)
  if (input.paid_from) out.paid_from = input.paid_from;
  out.unit_hint = core.unitOf(c);
  if (out.due_on && !isDay(out.due_on)) throw fail('Datum als JJJJ-MM-TT');
  const reason = input.reason || before?.reason || types.get(c.type).extra.payment?.reason || 'other';
  if (!core.REASONS[reason]) throw fail(`Grund: ${Object.keys(core.REASONS).join(', ')}`);
  if (input.reference !== undefined || !before) out.reference = paymentReference(c.number, input.reference || (c.private ? core.REASONS[reason] : c.title));
  return { out, ref, reason };
}

/**
 * Against paying twice next to a linked invoice: same amount and same IBAN or payee is refused. Anything else is a further
 * payment, which only a person in the browser can say yes to.
 */
function guardLinked(linked, out, { further, yes }) {
  const open = linked.filter((o) => o.status === 'open');
  const iban = String(out.iban || '').replace(/\s+/g, '');
  const hit = open.find((o) => o.amount_cents === Number(out.amount_cents) && (same(o.iban, iban) || same(o.payee, out.payee)));
  if (hit) throw fail(`Dazu ist schon eine offene Zahlung verknüpft (${hit.payee}, ${costs.euro(hit.amount_cents)}). Bitte diese bezahlen oder die Verknüpfung lösen.`, 409);
  if (further && open.length && !yes) {
    const list = open.map((o) => `${o.amount_cents ? costs.euro(o.amount_cents) : 'ohne Betrag'} an ${o.payee || 'ohne Empfänger'}`).join(' und ');
    throw fail(`Zusätzlich zur offenen Zahlung über ${list} anlegen?`, 409, { code: 'extra_payment' });
  }
}

async function prepare(refNo, input, actor) {
  const c = load(refNo, actor);
  await payment.state(c.number, actor); // takes over linked ones, drops deleted ones
  const found = [];
  for (const r of core.records(c)) found.push({ r, order: await core.orderOf(r, actor) });
  const own = found.find((x) => !core.isLinked(x.order));
  if (own?.order.status === 'paid') throw fail('Diese Zahlung ist schon bezahlt', 409);
  const r = own?.r;
  const costId = input.cost_id === undefined ? r?.cost_id ?? null : Number(input.cost_id) || null;
  if (costId && !payment.candidates(c, actor).some((x) => x.id === costId)) throw fail('Diese Kostenzeile gehört nicht dazu');
  const { out, ref, reason } = await fieldsOf(c, input, r, actor);
  guardLinked(found.filter((x) => core.isLinked(x.order)).map((x) => x.order), { ...own?.order, ...out }, { further: !own, yes: actor.via === 'web' && input.extra === true });
  let order;
  if (own) order = await apps.call('finance', 'PATCH', `/payments/orders/${r.finance_id}`, actor, out);
  else {
    const made = await apps.call('finance', 'POST', '/payments/orders', actor, { ...out, source_ref: c.number, title: `Vorgang ${c.number}` });
    // the order was there already (e.g. the answer got lost): bring it up to date
    order = made.duplicate ? await apps.call('finance', 'PATCH', `/payments/orders/${made.id}`, actor, out) : made;
  }
  tx(() => {
    const db = getDb();
    core.insert(c, order.id, reason);
    db.prepare('UPDATE case_payments SET payee_ref = ?, reason = ?, cost_id = ?, updated_at = ? WHERE case_id = ? AND finance_id = ?').run(ref, reason, costId, nowIso(), c.id, order.id);
    db.prepare("UPDATE case_payments SET confirmed = '', confirmed_by = '' WHERE case_id = ? AND finance_id = ? AND confirmed <> ?").run(c.id, order.id, core.fingerprint(order));
    db.prepare('UPDATE case_costs SET payment_id = NULL WHERE payment_id = ?').run(order.id);
    if (costId) db.prepare('UPDATE case_costs SET payment_id = ? WHERE id = ?').run(order.id, costId);
    events.add(c.id, actor, { kind: 'payment', text: `Zahlung vorbereitet: ${order.amount_cents ? costs.euro(order.amount_cents) : 'ohne Betrag'} an ${order.payee || 'ohne Empfänger'}` });
  });
  const approval = types.get(c.type).extra.payment?.approval_status;
  if (approval) core.move(c.number, approval, actor);
  return payment.state(c.number, actor);
}

module.exports = { prepare };
