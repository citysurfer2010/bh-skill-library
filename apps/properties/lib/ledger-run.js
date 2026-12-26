'use strict';
/**
 * The run: Sollstellung for every tenancy, the bank bookings, automatic assignment. At start and then every hour; on the 1st the new
 * month is there, missed months are caught up, a second run adds nothing. dry_run does all of it and takes it back.
 */
const { one, run: sql, tx } = require('./db');
const { only, yes } = require('./values');
const guarded = require('./refusals');
const people = require('./people');
const { postAlone } = require('./ledger-post');
const { stateOf } = require('./ledger-state');
const payments = require('./ledger-payments');
const match = require('./ledger-match');
const { unassignedCount } = require('./ledger-assign');
const { ledgerAgreements, agreementOf, tenantsOf, settingsOf, enable, isSetUp } = require('./ledger-common');
const setup = require('./ledger-setup');

const SYSTEM = { email: 'system', via: 'run' };
const state = (key) => one('SELECT value FROM ledger_state WHERE key = ?', key)?.value || null;
const remember = (key, value) => sql('INSERT INTO ledger_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
const NONE = { bookings: [], failed: [] };

/** Inside a transaction: book what is due, take in the bank bookings, assign the clear ones. */
function book(bank, actor, list) {
  const out = { created: 0, reversed: 0, failed: [] };
  enable();
  for (const a of list) {
    const done = postAlone(a, actor);
    if (done.failed) { out.failed.push({ agreement: a.number, message: done.failed }); continue; }
    out.created += done.created; out.reversed += done.reversed;
  }
  out.imported = payments.importBank(bank, actor);
  out.assigned = match.auto(payments.accounts(), actor);
  return out;
}

/** proposals: Map id → the start the preview proposes for an account nobody has set up. */
function report(list, proposals) {
  const rows = list.filter(isSetUp).map((a) => {
    const s = stateOf(a);
    const proposed = proposals.get(a.id);
    return { agreement: a.number, tenants: tenantsOf(a), setup: !proposed, ...(proposed ? { payments_found: proposed.payments_found } : {}), ledger_from: settingsOf(a).ledger_from, due_total_cents: s.items.reduce((sum, i) => sum + i.amount_cents, 0), paid_cents: s.paid, open_cents: s.balance };
  });
  const sum = (key) => rows.reduce((total, r) => total + r[key], 0);
  const free = one(`SELECT coalesce(sum(abs(amount_cents) - (SELECT coalesce(sum(amount_cents), 0) FROM ledger_share s WHERE s.payment = p.id AND s.released_at IS NULL)), 0) AS s FROM ledger_payment p WHERE cancelled_at IS NULL`).s;
  return { agreements: rows.length, not_set_up: list.length - list.filter(isSetUp).length + proposals.size, due_total_cents: sum('due_total_cents'), paid_cents: sum('paid_cents'), open_cents: sum('open_cents'), unassigned: unassignedCount(), unassigned_cents: free, rows };
}

/** input: { dry_run, fetch (default true), agreement } */
async function run(input, user) {
  only(input, ['dry_run', 'fetch', 'agreement']);
  const one_ = input.agreement ? agreementOf(input.agreement, { write: true }) : null;
  const dry = yes(input.dry_run);
  const bank = input.fetch === undefined || yes(input.fetch) ? await payments.fetchBank(user, { all: dry }) : NONE;
  // the preview also shows the accounts not set up yet, each from the month its payments begin
  const proposals = dry ? setup.propose(bank, user) : new Map();
  const rollback = new Error('dry_run');
  let out;
  try {
    guarded(() => {
      const list = one_ ? [one_] : ledgerAgreements();
      setup.assume(proposals);
      const booked = book(bank, user, list);
      out = { dry_run: dry, ...booked, fetch_failed: bank.failed, ...report(list, new Map([...proposals].filter(([id]) => list.some((a) => a.id === id)))) };
      if (dry) throw rollback;
    });
  } catch (e) { if (e !== rollback) throw e; }
  if (!dry && bank !== NONE) remember('fetch_user', user.email);
  return out;
}

/** „Zahlungen abrufen“ */
async function fetchPayments(input, user, actor = user) {
  only(input, []);
  const bank = await payments.fetchBank(user);
  const out = guarded(() => ({ imported: payments.importBank(bank, actor), assigned: match.auto(payments.accounts(), actor) }));
  if (!bank.failed.length) remember('fetched_at', new Date().toISOString());
  remember('fetch_user', user.email);
  return { ...out, unassigned: unassignedCount(), fetch_failed: bank.failed };
}

/** The daily run; the bank is asked every four hours for the person who did it last, else the first admin of the app. */
async function tick(now = Date.now()) {
  tx(() => book(NONE, SYSTEM, ledgerAgreements()));
  const email = state('fetch_user') || people.admins()[0]?.email;
  if (!email || now - Date.parse(state('fetched_at') || 0) < 4 * 3600_000) return { fetched: false };
  if (!payments.accounts().size) return { fetched: false };
  // asked on behalf of a person, booked by the system
  const out = await fetchPayments({}, { email, via: 'run' }, SYSTEM);
  return { fetched: true, ...out };
}

function start() {
  enable();
  const go = () => tick().then((r) => { for (const f of r.fetch_failed || []) console.error(`[properties] Mieterkonten ${f.account}: ${f.message}`); })
    .catch((e) => console.error('[properties] Mieterkonten:', e.message));
  setTimeout(go, 20_000).unref();
  setInterval(go, 3600_000).unref();
}

module.exports = { run, fetchPayments, tick, start };
