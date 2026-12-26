'use strict';
/**
 * The first build: for every account without a start, the month its payments begin. Everything is tried in a transaction and
 * taken back; nothing is written.
 */
const { one, run } = require('./db');
const guarded = require('./refusals');
const { today, addDays } = require('./dates');
const cal = require('./ledger-calendar');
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
        out.set(a.id, { agreement: a, ledger_from: clamp(a, cal.monthOf(first ? addDays(first, 10) : today())), payments_found: !!first });
      }
      throw rollback;
    });
  } catch (e) { if (e !== rollback) throw e; }
  return out;
}

/** Inside a transaction that is taken back: act as if the proposals had been taken over. */
const assume = (proposals) => { for (const p of proposals.values()) write(p.agreement, p.ledger_from); };

module.exports = { propose, assume };
