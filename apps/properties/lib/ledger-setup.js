'use strict';
/**
 * The first build: for every account without a start, the month its payments begin. Everything is tried in a transaction and
 * taken back; nothing is written.
 */
const { all, one, run } = require('./db');
const guarded = require('./refusals');
const { today, addDays } = require('./dates');
const cal = require('./ledger-calendar');
const soll = require('./ledger-soll');
const { postAlone } = require('./ledger-post');
const payments = require('./ledger-payments');
const match = require('./ledger-match');
const { ledgerAgreements, isSetUp, enable } = require('./ledger-common');

const BY = 'system';
const write = (a, month) => run(`INSERT INTO ledger_account (agreement, ledger_from, updated_by, updated_at) VALUES (?, ?, ?, ?)
  ON CONFLICT(agreement) DO UPDATE SET ledger_from = excluded.ledger_from`, a.id, month, BY, today());

/** Within the tenancy and never after the current month. */
function clamp(a, month) {
  const last = cal.monthOf(a.end_on && a.end_on < today() ? a.end_on : today());
  const first = cal.monthOf(a.start_on);
  return month > last ? last : month < first ? first : month;
}

/**
 * The first month in which what came into the account of this tenancy alone adds up to exactly its rent, whoever paid it
 * (a parent, the Jobcenter, two halves). Money paid up to ten days early counts for the following month; only if no month
 * fits that way, the calendar month is tried. A proposal for the start, nothing is assigned by it.
 */
function monthByTotals(a, accounts) {
  const lists = [...accounts].filter(([, list]) => list.some((o) => o.id === a.id));
  const terms = soll.termsOf(a);
  const months = cal.monthsBetween(cal.monthOf(a.start_on), cal.monthOf(a.end_on && a.end_on < today() ? a.end_on : today()));
  const paid = lists.flatMap(([id, list]) => all(`SELECT * FROM ledger_payment p WHERE source = 'bank' AND account = ? AND amount_cents > 0 AND cancelled_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM ledger_share s WHERE s.payment = p.id AND s.released_at IS NULL AND (s.target <> 'rent' OR s.agreement <> ?))`, id, a.id)
    .filter((p) => !match.namesOther(a, p, list)).map((p) => ({ ...p, list })));
  for (const shift of [10, 0]) {
    const found = months.find((month) => {
      const own = paid.filter((p) => cal.monthOf(addDays(p.booked_on, shift)) === month
        && p.list.filter((o) => soll.spanOf(o, month)).every((o) => o.id === a.id));
      const rent = soll.monthRows(a, month, terms, []).rows.reduce((s, r) => s + r.amount_cents, 0);
      return rent > 0 && own.reduce((s, p) => s + p.amount_cents, 0) === rent;
    });
    if (found) return found;
  }
  return null;
}

/** → Map agreement id → { agreement, ledger_from, payments_found } */
function propose(bank, actor) {
  const out = new Map();
  const rollback = new Error('rollback');
  try {
    guarded(() => {
      enable();
      const list = ledgerAgreements();
      const unset = list.filter((a) => !isSetUp(a) && a.start_on <= today());
      for (const a of unset) write(a, cal.monthOf(a.start_on));
      for (const a of list) postAlone(a, actor);
      payments.importBank(bank, actor);
      match.auto(payments.accounts(), actor);
      for (const a of unset) {
        const first = one(`SELECT min(p.booked_on) AS day FROM ledger_share s JOIN ledger_payment p ON p.id = s.payment
          WHERE s.agreement = ? AND s.target = 'rent' AND s.released_at IS NULL AND p.amount_cents > 0`, a.id).day;
        // rent paid up to ten days early belongs to the following month
        const found = [first && cal.monthOf(addDays(first, 10)), monthByTotals(a, payments.accounts())].filter(Boolean).sort()[0];
        out.set(a.id, { agreement: a, ledger_from: clamp(a, found || cal.monthOf(today())), payments_found: !!found });
      }
      throw rollback;
    });
  } catch (e) { if (e !== rollback) throw e; }
  return out;
}

/** Inside a transaction that is taken back: act as if the proposals had been taken over. */
const assume = (proposals) => { for (const p of proposals.values()) write(p.agreement, p.ledger_from); };

module.exports = { propose, assume };
