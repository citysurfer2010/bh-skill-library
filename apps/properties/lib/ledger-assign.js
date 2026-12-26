'use strict';
/** „Zuzuordnen“: booking, splitting, releasing and the confirmed payers. Everything can be undone and stays in the history. */
const { all, one, run, nowIso } = require('./db');
const guarded = require('./refusals');
const { only, yes } = require('./values');
const { cleanIban, ibanValid, ibanGroups } = require('./format');
const page = require('./page');
const { fail } = require('./errors');
const f = require('./ledger-input');
const { put, rest } = require('./ledger-shares');
const match = require('./ledger-match');
const reconcile = require('./ledger-reconcile');
const { numberOf, idOf, agreementOf, note, insert, stamp, tenantsOf, unitLabel } = require('./ledger-common');

const paymentOf = (ref) => {
  const p = one('SELECT * FROM ledger_payment WHERE id = ?', idOf('payment', ref));
  if (!p) throw fail('Diese Zahlung gibt es nicht', 404);
  return p;
};

const sharesOf = (id) => all(`SELECT s.*, a.number AS agreement_number, l.id AS linked_id FROM ledger_share s LEFT JOIN agreement a ON a.id = s.agreement LEFT JOIN ledger_payment l ON l.id = s.linked WHERE s.payment = ? ORDER BY s.id`, id)
  .map((s) => ({ share: s.id, target: s.target, agreement: s.agreement_number, amount_cents: s.amount_cents, month: s.month, kind: s.kind, reason: s.reason, how: s.how, linked: numberOf('payment', s.linked_id),
    created_by: s.created_by, created_at: s.created_at, released_at: s.released_at, release_reason: s.release_reason }));

const shown = (p) => ({ ...reconcile.marksOf(p), payment: numberOf('payment', p.id), source: p.source, method: p.method, booked_on: p.booked_on, amount_cents: p.amount_cents, fee_cents: p.fee_cents, counterparty: p.counterparty,
  iban: p.iban ? ibanGroups(p.iban) : null, text: p.text, cancelled: !!p.cancelled_at, open_cents: p.cancelled_at ? 0 : rest(p), shares: sharesOf(p.id) });

function remember(agreementId, p, actor) {
  if (!p.iban || one('SELECT 1 FROM ledger_payer WHERE agreement = ? AND iban = ? AND removed_at IS NULL', agreementId, p.iban)) return;
  insert('ledger_payer', { agreement: agreementId, iban: p.iban, name: p.counterparty, ...stamp(actor) });
  note(agreementId, actor, 'payer', `${p.counterparty} ${ibanGroups(p.iban)}`);
}

const released = (shareList, reason, actor) => {
  for (const s of shareList) {
    run('UPDATE ledger_share SET released_at = ?, released_by = ?, release_reason = ? WHERE id = ?', nowIso(), actor.email, reason, s.id);
    if (s.agreement) note(s.agreement, actor, 'payment_released', `${numberOf('payment', s.payment)}: ${reason}`);
  }
};
const rentOf = (id) => all("SELECT * FROM ledger_share WHERE payment = ? AND released_at IS NULL AND target = 'rent'", id);

/** Money that went back: the rent assignment is taken back on both sides and both bookings point at each other. */
function giveBack(p, part, actor) {
  const reason = f.words(part.reason);
  if (!reason) throw fail('Grund: fehlt');
  if (!f.given(part.payment)) throw fail('Gegenbuchung: die zugehörige Zahlung (ZB-…) angeben');
  const other = paymentOf(part.payment);
  released([...rentOf(p.id), ...rentOf(other.id)], reason, actor);
  const id = put(p, part, 'manual', actor);
  const amount_cents = one('SELECT amount_cents FROM ledger_share WHERE id = ?', id).amount_cents;
  put(other, { target: 'return', payment: numberOf('payment', p.id), reason, amount_cents }, 'manual', actor);
  return id;
}

/** parts: [{ target, agreement, amount_cents, month, kind, item, reason, payment }] */
function assign(ref, input, actor) {
  only(input, ['parts', 'remember']);
  const parts = Array.isArray(input.parts) ? input.parts : [];
  if (!parts.length) throw fail('parts: mindestens ein Teil');
  return guarded(() => {
    const p = paymentOf(ref);
    if (p.cancelled_at) throw fail('Diese Zahlung ist storniert', 409);
    for (const part of parts) {
      only(part, ['target', 'agreement', 'amount_cents', 'month', 'kind', 'item', 'reason', 'payment']);
      const id = part.target === 'return' ? giveBack(p, part, actor) : put(p, part, 'manual', actor);
      const share = one('SELECT target, agreement FROM ledger_share WHERE id = ?', id);
      if (share.agreement) note(share.agreement, actor, 'payment_assigned', numberOf('payment', p.id));
      // a payer a person confirmed once is recognised from then on
      if (share.agreement && p.source === 'bank' && p.amount_cents > 0 && (input.remember === undefined || yes(input.remember))) remember(share.agreement, p, actor);
    }
    return shown(p);
  });
}

function release(ref, input, actor) {
  only(input, ['share', 'reason']);
  const reason = f.words(input.reason);
  if (!reason) throw fail('Grund: fehlt');
  return guarded(() => {
    const p = paymentOf(ref);
    const live = all('SELECT * FROM ledger_share WHERE payment = ? AND released_at IS NULL', p.id).filter((s) => !f.given(input.share) || s.id === Number(input.share));
    if (!live.length) throw fail('Hier ist nichts zugeordnet', 409);
    // a return belongs to both bookings: releasing one releases the other
    const others = live.filter((s) => s.target === 'return' && s.linked).flatMap((s) => all("SELECT * FROM ledger_share WHERE payment = ? AND linked = ? AND target = 'return' AND released_at IS NULL", s.linked, p.id));
    for (const s of [...live, ...others]) {
      run('UPDATE ledger_share SET released_at = ?, released_by = ?, release_reason = ? WHERE id = ?', nowIso(), actor.email, reason, s.id);
      if (s.agreement) note(s.agreement, actor, 'payment_released', `${numberOf('payment', p.id)}: ${reason}`);
    }
    return shown(p);
  });
}

const OPEN = `SELECT * FROM ledger_payment p WHERE cancelled_at IS NULL AND abs(amount_cents) > (SELECT coalesce(sum(amount_cents), 0) FROM ledger_share s WHERE s.payment = p.id AND s.released_at IS NULL)`;
const unassignedCount = () => one(`SELECT count(*) AS n FROM (${OPEN})`).n;

/** Incoming money still waiting that points to this tenancy (payer, text, or the only one of the account running that day). */
function waitingFor(number) {
  const map = require('./ledger-payments').accounts();
  const rows = all(`${OPEN} AND source = 'bank' AND amount_cents > 0`).filter((p) => match.proposals(p, map.get(p.account) || []).some((x) => x.agreement === number && x.related));
  return { count: rows.length, cents: rows.reduce((s, p) => s + rest(p), 0) };
}

/** A live share with the names of its tenancy, for the list of what is done. */
const named = (share) => {
  if (!share.agreement) return share;
  const a = agreementOf(share.agreement);
  return { ...share, tenants: tenantsOf(a), unit: unitLabel(a) };
};

/** Payments with a live share of these targets. */
const decided = (targets) => `SELECT * FROM ledger_payment p WHERE cancelled_at IS NULL AND EXISTS (SELECT 1 FROM ledger_share s WHERE s.payment = p.id AND s.released_at IS NULL AND s.target IN (${targets}))`;
const VIEWS = { open: OPEN, done: decided("'rent', 'link', 'return'"), aside: decided("'not_rent', 'deposit'"), all: 'SELECT * FROM ledger_payment' };

/** view: open (with proposals) | done (assigned) | aside (not rent, deposit; both to look up and take back) | all; agreement: its payments, assigned ones included. */
function payments(query = {}) {
  only(query, ['view', 'agreement', 'limit']);
  const view = String(query.view || (query.agreement ? 'all' : 'open'));
  if (!Object.hasOwn(VIEWS, view)) throw fail(`Unbekannte Ansicht: ${view}`);
  const takenBack = view === 'done' || view === 'aside';
  let rows = all(`${VIEWS[view]} ORDER BY booked_on DESC, id DESC`);
  if (query.agreement) {
    const ids = new Set(all('SELECT payment FROM ledger_share WHERE agreement = ?', agreementOf(query.agreement).id).map((r) => r.payment));
    rows = rows.filter((r) => ids.has(r.id));
  }
  const cut = page(rows, query.limit);
  const map = require('./ledger-payments').accounts();
  const items = cut.items.map((p) => ({ ...shown(p), proposals: !takenBack && !p.cancelled_at && rest(p) && p.source === 'bank' ? match.proposals(p, map.get(p.account) || []) : [] }));
  return { view, ...cut, waiting_count: unassignedCount(), items: takenBack ? items.map((p) => ({ ...p, shares: p.shares.filter((s) => !s.released_at).map(named) })) : items };
}

function payers(ref) {
  const a = agreementOf(ref);
  return { agreement: a.number, items: all('SELECT * FROM ledger_payer WHERE agreement = ? ORDER BY id', a.id).map((r) => ({ iban: ibanGroups(r.iban), name: r.name, created_by: r.created_by, created_at: r.created_at, removed_at: r.removed_at })) };
}

function savePayer(ref, input, actor) {
  only(input, ['iban', 'name', 'remove']);
  if (!ibanValid(input.iban || '')) throw fail('IBAN: Die Prüfsumme stimmt nicht');
  const iban = cleanIban(input.iban);
  return guarded(() => {
    const a = agreementOf(ref, { write: true });
    if (yes(input.remove)) {
      if (!run('UPDATE ledger_payer SET removed_at = ?, removed_by = ? WHERE agreement = ? AND iban = ? AND removed_at IS NULL', nowIso(), actor.email, a.id, iban).changes) throw fail('Dieser Zahler ist nicht eingetragen', 404);
      note(a.id, actor, 'payer_removed', ibanGroups(iban));
    } else remember(a.id, { iban, counterparty: f.words(input.name, 120) || '' }, actor);
    return payers(a.number);
  });
}

module.exports = { assign, release, payments, payers, savePayer, unassignedCount, waitingFor };
