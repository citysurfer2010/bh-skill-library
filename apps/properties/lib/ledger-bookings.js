'use strict';
/** „Buchung erfassen“: a fixed list of types, each with its direction and what it needs. Cancel instead of change. */
const { all, one, run, nowIso } = require('./db');
const guarded = require('./refusals');
const { only, yes } = require('./values');
const { stateOf } = require('./ledger-state');
const { today } = require('./dates');
const { fail } = require('./errors');
const { date } = require('./format');
const cal = require('./ledger-calendar');
const { post } = require('./ledger-post');
const { checks } = require('./ledger-booking-checks');
const plan = require('./ledger-plan');
const f = require('./ledger-input');
const { KINDS, numberOf, idOf, agreementOf, requireSetUp, cutoffOf, note, insert, stamp, liveItems, reverseItem, itemOf } = require('./ledger-common');

const CLAIMS = ['utility_back', 'small_repair', 'damage', 'electricity', 'cleaning', 'keys', 'dunning_fee', 'return_debit_fee', 'other_claim'];
const CREDITS = ['utility_credit', 'tenant_repair', 'refund', 'goodwill', 'waiver', 'other_credit', 'deposit_offset', 'opening_offset'];
const TYPES = [...CLAIMS, ...CREDITS, 'reduction', 'installments'];
const FIELDS = ['type', 'date', 'due_on', 'amount_cents', 'text', 'reason', 'document_ref', 'case_ref', 'year', 'from', 'to', 'monthly_cents', 'percent', 'disputed', 'item', 'movement', 'override_reason', 'parts', 'installment_cents', 'first_due_on', 'external_key', 'items'];

const shown = (b) => ({ number: numberOf('booking', b.id), type: b.type, amount_cents: b.amount_cents, booked_on: b.booked_on, due_on: b.due_on, details: JSON.parse(b.data), cancelled_at: b.cancelled_at,
  items: all('SELECT id FROM ledger_item WHERE booking = ? AND reverses IS NULL ORDER BY id', b.id).map((i) => numberOf('item', i.id)) });

/** → { row: the booking header, data, item: the line in the account or null } */
function prepare(a, input) {
  const type = String(input.type || '');
  if (!TYPES.includes(type)) throw fail(`Buchungsart unbekannt. Möglich: ${TYPES.join(', ')}`);
  const booked = f.day(input.date, 'Datum') || today();
  if (booked > today()) throw fail('Datum: nicht in der Zukunft');
  const row = { type, booked_on: booked, due_on: f.day(input.due_on, 'Fällig am'), amount_cents: null, text: f.words(input.text), reason: f.words(input.reason), document_ref: f.doc(input.document_ref), case_ref: f.words(input.case_ref, 40) };
  if (type === 'reduction') return { row, data: checks.reduction(a, input, row), item: null };
  if (type === 'installments') return { row, data: checks.installments(a, input, row), item: null };
  const cut = cutoffOf(a).items;
  if (cut && booked < cut) throw fail(`Datum vor dem Buchungsbeginn (${date(cut)}): das steckt im Anfangssaldo`, 409, { code: 'before_start' });
  const extra = checks[type]?.(a, input, row) || {};
  const claim = CLAIMS.includes(type);
  const amount = extra.amount ?? f.cents(input.amount_cents, 'Betrag');
  if (claim && !row.due_on) throw fail('Fällig am: fehlt');
  if (['other_claim', 'other_credit'].includes(type) && !row.text) throw fail('Text: fehlt');
  row.amount_cents = amount; row.due_on = row.due_on || booked;
  const parent = !claim && input.item ? itemOf(a, input.item) : null;
  if (parent && parent.amount_cents <= 0) throw fail('Eine Gutschrift bezieht sich nur auf eine Forderung');
  const item = { class: claim ? 'claim' : 'credit', kind: type, month: cal.monthOf(claim ? row.due_on : booked), date: booked, due_on: row.due_on, amount_cents: claim ? amount : -amount, source: 'manual',
    text: row.text || `${KINDS[type]}${extra.data?.year ? ` ${extra.data.year}` : ''}`, year: extra.data?.year || null, parent_slot: extra.parent_slot || (parent ? parent.slot || `i:${parent.id}` : null) };
  return { row: { ...row, ref_key: extra.ref_key || null }, data: extra.data || {}, item };
}

/** dry_run: books, reads what the balance would be, and takes everything back. */
function book(ref, input, actor) {
  only(input, [...FIELDS, 'dry_run']);
  const rollback = new Error('dry_run');
  let out;
  try {
    guarded(() => {
      const a = agreementOf(ref, { write: true });
      requireSetUp(a);
      const dry = yes(input.dry_run);
      const key = f.words(input.external_key, 120);
      const known = key && one('SELECT * FROM ledger_booking WHERE created_by = ? AND external_key = ?', actor.email, key);
      if (known) { out = { ...shown(known), duplicate: true }; return; }
      const before = dry ? stateOf(a).balance : null;
      // several claims in one go: one plan each, all of them or none
      const plans = Array.isArray(input.items) && input.type === 'installments' ? plan.split(a, input) : null;
      const inputs = plans ? plans.map((p) => ({ type: 'installments', date: input.date, reason: input.reason, text: input.text, item: p.item, parts: p.parts })) : [input];
      const group = plans ? require('node:crypto').randomUUID() : null;
      const made = inputs.map((one_, i) => {
        const { row, data, item } = prepare(a, one_);
        const id = insert('ledger_booking', { agreement: a.id, ref_key: null, ...row, data: JSON.stringify(group ? { ...data, group } : data), external_key: key && i ? `${key}#${i}` : key, ...stamp(actor) });
        if (item) insert('ledger_item', { agreement: a.id, ...item, booking: id, ...stamp(actor) });
        note(a.id, actor, 'booking', `${numberOf('booking', id)} ${row.type}`);
        return { id, data };
      });
      post(a, actor);
      out = { ...shown(one('SELECT * FROM ledger_booking WHERE id = ?', made[0].id)), ...(plans ? { numbers: made.map((m) => numberOf('booking', m.id)) } : {}) };
      if (!dry) return;
      const parts = plans ? plan.perDay(plans) : made[0].data.parts;
      out = { dry_run: true, balance_before_cents: before, balance_after_cents: stateOf(a).balance, ...(parts ? { parts } : {}) };
      throw rollback;
    });
  } catch (e) { if (e !== rollback) throw e; }
  return out;
}

function cancel(ref, input, actor) {
  only(input, ['reason']);
  const reason = f.words(input.reason);
  if (!reason) throw fail('Grund für das Storno fehlt');
  return guarded(() => {
    const row = one('SELECT * FROM ledger_booking WHERE id = ?', idOf('booking', ref));
    if (!row) throw fail('Diese Buchung gibt es nicht', 404);
    if (row.cancelled_at) throw fail('Diese Buchung ist schon storniert', 409);
    const a = one('SELECT * FROM agreement WHERE id = ?', row.agreement);
    // a plan over several claims was booked as one and is taken back as one
    const { group } = JSON.parse(row.data);
    const together = group ? all('SELECT * FROM ledger_booking WHERE agreement = ? AND type = ? AND cancelled_at IS NULL', row.agreement, row.type).filter((b) => JSON.parse(b.data).group === group) : [row];
    for (const b of together) run('UPDATE ledger_booking SET cancelled_at = ?, cancelled_by = ?, cancel_reason = ? WHERE id = ?', nowIso(), actor.email, reason, b.id);
    // lines of a reduction are taken back by the run, all others here
    for (const item of liveItems(a.id).filter((i) => i.booking === row.id && !String(i.slot || '').startsWith('r:'))) reverseItem(item, actor, `Storno: ${reason}`);
    post(a, actor);
    note(a.id, actor, 'booking_cancel', `${numberOf('booking', row.id)}: ${reason}`);
    return shown(one('SELECT * FROM ledger_booking WHERE id = ?', row.id));
  });
}

module.exports = { book, cancel, TYPES, CLAIMS, CREDITS };
