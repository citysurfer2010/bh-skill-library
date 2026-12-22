'use strict';
/** What is computed for a deposit from its movements and claims: received, balance per account, reserved, state and hints. */
const { all, one } = require('./db');
const { today, addMonths } = require('./dates');
const { ibanShort, euro, date } = require('./format');
const { forDeposit, settledYear, deadlinePassed } = require('./retention');

const STATUS = { open: 'Offen', partial: 'Teilweise eingegangen', complete: 'Vollständig', refill: 'Aufzufüllen', settling: 'In Abrechnung', settled: 'Abgerechnet' };
/** Movements by which money (or a guarantee) left a deposit. */
const OUT = "('offset', 'refund', 'guarantee_out', 'guarantee_call')";

/** → [{ account (number|null), label, iban_short, balance_cents }] where the money of a deposit lies; a guarantee lies nowhere. */
function balancesOf(d) {
  if (d.kind === 'guarantee') return [];
  return all('SELECT account, sum(amount) AS s FROM deposit_ledger WHERE deposit = ? GROUP BY account HAVING s <> 0 ORDER BY account', d.id).map((r) => {
    const a = r.account && one('SELECT number, label, iban FROM bank_account WHERE id = ?', r.account);
    return { account: a ? a.number : null, label: a ? a.label : d.kind === 'cash' ? 'Konto unbekannt' : 'Ohne Konto', iban_short: a ? ibanShort(a.iban) : null, balance_cents: r.s };
  });
}

/** An account for deposits by its kind or by an assignment for them. */
const forDeposits = (number, on) => !!one(`SELECT 1 FROM bank_account b WHERE b.number = ? AND (b.kind = 'deposit' OR EXISTS (SELECT 1 FROM account_assignment z WHERE z.bank_account = b.id
  AND z.purpose = 'deposit' AND z.archived_at IS NULL AND (z.valid_from IS NULL OR z.valid_from <= ?) AND (z.valid_to IS NULL OR z.valid_to >= ?)))`, number, on, on);

const balanceOf = (id) => one('SELECT coalesce(sum(amount), 0) AS s FROM deposit_ledger WHERE deposit = ?', id).s;
const receivedOf = (id) => one(`SELECT coalesce(sum(CASE WHEN reverses IS NULL THEN amount_cents ELSE -amount_cents END), 0) AS s FROM deposit_movement
  WHERE deposit = ? AND kind IN ('payment', 'guarantee_in')`, id).s;

/** § 551 BGB: at most three net cold rents for a flat, all deposits of the agreement together that are not settled. */
function overLimit(d, ended) {
  const flat = one("SELECT 1 FROM agreement_unit au JOIN unit u ON u.id = au.unit WHERE au.agreement = ? AND au.archived_at IS NULL AND u.kind = 'flat'", d.agreement);
  const rent = one("SELECT amount_cents FROM term WHERE agreement = ? AND kind = 'cold_rent' AND archived_at IS NULL ORDER BY valid_from LIMIT 1", d.agreement);
  if (!flat || !rent) return null;
  const settled = (x) => ended && balanceOf(x.id) === 0 && receivedOf(x.id) > 0;
  const total = all('SELECT id, target_cents FROM deposit WHERE agreement = ? AND archived_at IS NULL', d.agreement).filter((x) => !settled(x)).reduce((s, x) => s + x.target_cents, 0);
  return total > 3 * rent.amount_cents ? `Das Soll (${euro(total)}) liegt über drei Nettokaltmieten (${euro(3 * rent.amount_cents)}, § 551 BGB).` : null;
}

/** What should have arrived by today: the rates that are due, the first on the due date, the others monthly. */
function dueBy(d, now) {
  if (!d.due_on) return 0;
  const rates = d.installments || 1;
  const due = Array.from({ length: rates }, (_, i) => addMonths(d.due_on, i)).filter((day) => day < now).length;
  return Math.floor((d.target_cents * due) / rates);
}

/** The account assigned to the agreement for deposits fills in new deposits; a deposit lying elsewhere is pointed out. */
function otherAccount(d, balances, now) {
  const assigned = one(`SELECT b.number, b.label FROM account_assignment z JOIN bank_account b ON b.id = z.bank_account WHERE z.agreement = ? AND z.purpose = 'deposit' AND z.archived_at IS NULL
    AND (z.valid_from IS NULL OR z.valid_from <= ?) AND (z.valid_to IS NULL OR z.valid_to >= ?) ORDER BY z.id DESC`, d.agreement, now, now);
  if (!assigned || d.kind === 'guarantee') return null;
  const planned = d.bank_account ? [one('SELECT number FROM bank_account WHERE id = ?', d.bank_account).number] : [];
  const used = balances.some((b) => b.account) ? balances.filter((b) => b.account).map((b) => b.account) : planned;
  return used.some((n) => n !== assigned.number) ? `Die Kaution liegt nicht auf dem am Mietverhältnis für die Kaution zugeordneten Konto (${assigned.label}).` : null;
}

/** Hints, never a lock. */
function noticesOf(d, { balance, balances, received, reserved, claims, toPay, ended, settled, endOn, now }) {
  const out = [];
  const hint = (code, text) => out.push({ severity: 'warning', code, text });
  const limit = !settled && overLimit(d, ended);
  if (limit) hint('over_limit', limit);
  if (!settled && !d.target_cents) hint('target_missing', 'Das Soll fehlt.');
  if (!ended && received < dueBy(d, now)) hint('payment_overdue', `Kaution überfällig: fällig waren ${euro(dueBy(d, now))}, eingegangen sind ${euro(received)}.`);
  const wrong = d.kind === 'cash' ? balances.filter((b) => b.account && !forDeposits(b.account, now)) : [];
  if (wrong.length) hint('wrong_account', `Die Barkaution liegt auf ${wrong.map((b) => b.label).join(', ')}, keinem Kautionskonto: sie ist getrennt vom eigenen Vermögen anzulegen.`);
  if (d.kind === 'cash' && balances.some((b) => !b.account)) hint('unknown_account', 'Für einen Teil des Bestands ist kein Konto erfasst (Umbuchung auf das richtige Konto buchen).');
  // the account the deposit is meant for, and those money lies on
  const numbers = new Set([...balances.map((b) => b.account), d.bank_account && one('SELECT number FROM bank_account WHERE id = ?', d.bank_account).number].filter(Boolean));
  for (const number of numbers) {
    const a = one('SELECT number, label, valid_to FROM bank_account WHERE number = ?', number);
    if (a.valid_to && a.valid_to < now) hint('account_ended', `Das Konto ${a.label} (${a.number}) ist seit dem ${date(a.valid_to)} beendet: anderes Kautionskonto wählen bzw. umbuchen.`);
  }
  if (one(`SELECT 1 FROM deposit_effective e JOIN bank_account a ON a.id = e.account WHERE e.deposit = ? AND a.valid_from_estimated = 1 AND e.booked_on < a.valid_from`, d.id)) {
    hint('booked_before_account', 'Es gibt Buchungen vor dem geschätzten Beginn des Kontos: Gültig ab am Konto prüfen.');
  }
  const other = otherAccount(d, balances, now);
  if (other) hint('account_differs', other);
  if (reserved > balance && one("SELECT 1 FROM deposit_effective WHERE deposit = ? AND kind IN ('refund', 'guarantee_out')", d.id)) {
    hint('refund_despite_claim', `Trotz offenem Einbehalt ausgezahlt oder zurückgegeben: zur Deckung fehlen ${euro(reserved - balance)}.`);
  }
  if (ended && endOn < addMonths(now, -6) && toPay) hint('overdue', 'Das Mietverhältnis ist seit über 6 Monaten beendet und die Kaution nicht abgerechnet.');
  const agreement = one('SELECT * FROM agreement WHERE id = ?', d.agreement);
  for (const year of [...new Set(claims.filter((c) => c.reason === 'utilities' && c.open_cents > 0).map((c) => c.year))].sort()) {
    if (settledYear(agreement, year)) hint('retention_statement', `Die Abrechnung ${year} liegt vor: Einbehalt auflösen.`);
    else if (deadlinePassed(year, now)) hint('retention_deadline', `Die Abrechnungsfrist für ${year} ist vorbei: Einbehalt prüfen.`);
  }
  return out;
}

/** Open claims of a deposit: what is not released and not yet offset. */
const openClaims = (id) => all(`SELECT c.id, c.status, c.reason, c.year, c.amount_cents + coalesce((SELECT sum(amount) FROM deposit_ledger l WHERE l.claim = c.id), 0) AS open_cents FROM deposit_claim c
  WHERE c.deposit = ? AND c.archived_at IS NULL AND c.status <> 'released'`, id);

/** Settled only once the tenancy has ended; while it runs, what was taken out has to be filled up again. */
function statusOf({ ended, balance, received, target, taken }) {
  if (ended && balance > 0) return 'settling';
  if (ended && received > 0) return 'settled';
  if (!ended && taken && balance < target) return 'refill';
  if (received > 0) return received >= target ? 'complete' : 'partial';
  return 'open';
}

function deposit(d, now = today()) {
  const agreement = one('SELECT end_on FROM agreement WHERE id = ?', d.agreement);
  const balance = balanceOf(d.id);
  const received = receivedOf(d.id);
  const claims = openClaims(d.id);
  const reserved = claims.reduce((s, c) => s + c.open_cents, 0);
  // only what is determined can be asked for; what is merely reserved never is
  const owed = claims.filter((c) => c.status === 'determined').reduce((s, c) => s + c.open_cents, 0);
  const ended = !!agreement.end_on && agreement.end_on < now;
  const taken = !!one(`SELECT 1 FROM deposit_effective WHERE deposit = ? AND kind IN ${OUT}`, d.id);
  const status = statusOf({ ended, balance, received, target: d.target_cents, taken });
  const balances = balancesOf(d);
  const guarantee = d.kind === 'guarantee';
  const payable = guarantee ? null : Math.max(0, balance - reserved);
  const toReturn = guarantee ? ended && balance > 0 && !reserved : null;
  return { utility_suggestions: forDeposit(d, now), received_cents: received, missing_cents: Math.max(0, d.target_cents - received), balance_cents: balance, balances, reserved_cents: reserved,
    // a guarantee pays nothing out: it is returned, once the tenancy ended and nothing is held back
    payable_cents: payable, to_return: toReturn,
    back_claim_cents: Math.max(0, owed - balance), refill_cents: status === 'refill' ? d.target_cents - balance : 0, claims_open: claims.length, status, status_label: STATUS[status],
    notices: noticesOf(d, { balance, balances, received, reserved, claims, toPay: guarantee ? toReturn : payable > 0, ended, settled: status === 'settled', endOn: agreement.end_on, now }) };
}

function claim(c) {
  const offset = one('SELECT coalesce(-sum(amount), 0) AS s FROM deposit_ledger WHERE claim = ?', c.id).s;
  return { offset_cents: offset, open_cents: c.status === 'released' ? 0 : c.amount_cents - offset };
}

function movement(m) {
  const counter = one('SELECT number FROM deposit_movement WHERE reverses = ?', m.id);
  // the balance after this booking by booking date, reversed pairs left out
  const after = one(`SELECT sum(e.amount) AS s, count(*) FILTER (WHERE e.movement = ?) AS own FROM deposit_effective e WHERE e.deposit = ? AND (e.booked_on < ? OR (e.booked_on = ? AND e.movement <= ?))`,
    m.id, m.deposit, m.booked_on, m.booked_on, m.id);
  return { reversed: !!counter, reversed_by: counter?.number || null, balance_after_cents: counter || m.reverses || !after.own ? null : after.s };
}

function settlement(s) {
  const counter = one('SELECT number FROM deposit_settlement WHERE reverses = ?', s.id);
  return { reversed: !!counter, reversed_by: counter?.number || null };
}

module.exports = { deposit, claim, movement, settlement, STATUS };
