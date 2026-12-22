'use strict';
/**
 * Running obligations of the owner: house money, property tax and contracts, and the standing orders that pay them. A house money
 * version counts only once resolved (a draft of the business plan is a preview); what was entered before there was a state counts
 * and says so.
 */
const { all, one } = require('./db');
const { today, addMonths } = require('./dates');
const { euro, date } = require('./format');

/** Versions of house money that count, without special levies (one-off). */
const COUNTS = "status IS NOT 'draft' AND kind <> 'special_levy'";
const PER_YEAR = { monthly: 12, quarterly: 4, half_year: 2, yearly: 1 };

const monthStart = (day) => `${day.slice(0, 7)}-01`;
const within = (r, day) => (!r.valid_from || r.valid_from <= day) && (!r.valid_to || r.valid_to >= day);
const sum = (list, of) => list.reduce((s, x) => s + of(x), 0);

/** The version the bank runs on a day: the latest one that is not a change still to be confirmed. */
function orderAt(chain, day) {
  const real = chain.filter((o) => !o.replaces || o.confirmed_on);
  const hit = real.filter((o) => o.valid_from <= day).at(-1);
  if (!hit) return null;
  const waiting = chain.some((o) => o.replaces === hit.id && !o.confirmed_on);
  if (!waiting && hit.valid_to && hit.valid_to < day) return null;
  return hit.last_on && hit.last_on < day ? null : hit;
}

/** Versions of one order belong together → arrays, oldest first. */
function chains() {
  const rows = all('SELECT * FROM standing_order WHERE archived_at IS NULL ORDER BY valid_from, id');
  const rootOf = new Map();
  for (const o of rows) rootOf.set(o.id, rootOf.get(o.replaces) ?? o.id);
  const out = new Map();
  for (const o of rows) out.set(rootOf.get(o.id), [...(out.get(rootOf.get(o.id)) || []), o]);
  return [...out.values()];
}

/** The series an order pays: contract:<id> or tax:<unit>. */
function keysOf(order) {
  const refs = [order, ...all('SELECT * FROM standing_order_item WHERE standing_order = ? AND archived_at IS NULL', order.id)];
  return refs.flatMap((r) => (r.contract ? [`contract:${r.contract}`] : r.tax_notice ? [`tax:${one('SELECT unit FROM tax_notice WHERE id = ?', r.tax_notice).unit}`] : []));
}

/** Everything paid by the same orders as a contract → { keys, chains } */
function joined(contractId) {
  const keys = new Set([`contract:${contractId}`]);
  const found = new Set();
  const list = chains().map((chain) => ({ chain, pays: keysOf(chain.at(-1)) }));
  for (let grown = true; grown;) {
    grown = false;
    for (const entry of list) {
      if (found.has(entry) || !entry.pays.some((k) => keys.has(k))) continue;
      found.add(entry); grown = true;
      for (const k of entry.pays) keys.add(k);
    }
  }
  return { keys: [...keys], chains: [...found].map((e) => e.chain) };
}

/**
 * What a retroactive resolution leaves open, as ONE number for a contract (and what is paid by the same orders): month by month
 * what is owed minus what the standing order paid, until today. Where no order is known (before the first one, or a direct debit),
 * the old amount counts as paid up to the month of the resolution and the new one after it. A person says when it is done
 * (retro_settled_on); that covers every resolution up to that day. → { contracts, charges, months, amount_cents, span, assumed, way } | null
 */
function arrears(contractId) {
  const group = joined(contractId);
  const contracts = group.keys.filter((k) => k.startsWith('contract:')).map((k) => Number(k.slice(9)));
  const charges = all(`SELECT c.*, k.payment_method AS method FROM charge c JOIN contract k ON k.id = c.contract WHERE c.contract IN (${contracts.map(() => '?').join(', ')}) AND c.archived_at IS NULL
    AND c.status IS NOT 'draft' AND c.kind <> 'special_levy' ORDER BY c.valid_from, c.id`, ...contracts);
  const settled = charges.map((c) => c.retro_settled_on).filter(Boolean).sort().at(-1) || '';
  const open = [];
  for (const c of charges) {
    if (c.status !== 'resolved' || !(c.valid_from < c.resolved_on) || c.retro_settled_on || c.resolved_on <= settled) continue;
    const prior = charges.filter((p) => p.unit === c.unit && p.kind === c.kind && p.valid_from < c.valid_from).at(-1);
    if (prior) open.push({ ...c, prior: prior.amount_cents });
  }
  if (!open.length) return null;
  const taxes = group.keys.filter((k) => k.startsWith('tax:')).map((k) => all('SELECT * FROM tax_notice WHERE unit = ? AND archived_at IS NULL ORDER BY valid_from', Number(k.slice(4))));
  const firstOrder = group.chains.flat().map((o) => o.valid_from).sort()[0];
  const debit = open.every((c) => c.method === 'direct_debit');
  const from = open.map((c) => monthStart(c.valid_from)).sort()[0];
  const hit = [];
  let owed = 0; let paid = 0; let assumed = false;
  for (let m = from; m <= today(); m = addMonths(m, 1)) {
    const due = sum(charges.filter((c) => within(c, m)), (c) => c.amount_cents);
    if (!due) continue;
    let had;
    if (!debit && firstOrder && m >= monthStart(firstOrder)) {
      const ordered = sum(group.chains.map((chain) => orderAt(chain, m)).filter(Boolean), (o) => (o.amount_cents * PER_YEAR[o.interval]) / 12);
      had = ordered - sum(taxes, (rows) => (rows.filter((r) => within(r, m)).at(-1)?.annual_cents || 0) / 12);
    } else {
      assumed = true;
      had = due - sum(open.filter((c) => within(c, m) && m <= monthStart(c.resolved_on)), (c) => c.amount_cents - c.prior);
    }
    if (Math.round(due - had)) hit.push(m);
    owed += due; paid += had;
  }
  const cents = Math.round(owed - paid);
  if (!cents) return null;
  const month = (day) => `${day.slice(5, 7)}/${day.slice(0, 4)}`;
  const span = `${hit.length} Monate (${month(hit[0])} bis ${month(hit.at(-1))})`;
  const note = assumed ? 'Ohne Auftrag gilt bis zum Beschluss der alte, danach der neue Betrag als bezahlt.' : '';
  const way = `${span}: ${euro(Math.abs(cents))} ${cents > 0 ? 'nachzuzahlen' : 'überzahlt'}${note ? `. ${note.slice(0, -1)}` : ''}`;
  return { contracts, charges: open.map((c) => c.number), months: hit.length, amount_cents: cents, span, note, way };
}

/** On the version itself: the open number of its contract, if it is one of the resolutions behind it. */
function retroactive(c) {
  if (!c.contract) return null;
  const open = arrears(c.contract);
  return open && open.charges.includes(c.number) ? { months: open.months, amount_cents: open.amount_cents, way: open.way } : null;
}

const previewText = (c) => `Voraussichtlich ${euro(c.amount_cents)} ab ${date(c.valid_from)}, Beschluss fehlt.`;

function charge(c) {
  const notices = [];
  if (c.status === 'draft') notices.push({ severity: 'info', code: 'not_resolved', text: previewText(c) });
  else if (!c.status) notices.push({ severity: 'info', code: 'resolution_unknown', text: 'Ohne Angaben zum Beschluss erfasst.' });
  return { counts: c.status !== 'draft', retroactive: retroactive(c), notices };
}

/** The balance is what is paid or asked for, not the peak; a payment is expected only once the statement is resolved. */
function costStatement(s) {
  // a back payment goes to the account valid on the day it is paid, never to that of the year that is settled
  const weg = require('./weg');
  const account = s.source === 'weg' ? weg.wegAccount(weg.propertyOfUnit(s.unit), 'house_money') : null;
  return { expected_payment_cents: s.resolved_on && s.resolved_on <= today() ? s.balance_cents : null, weg_account: account ? account.number : null };
}

module.exports = { COUNTS, PER_YEAR, charge, costStatement, previewText, arrears, retroactive, orderAt, chains, keysOf };
