'use strict';
/** Rules of a new movement, said in words before the database says them: which accounts its kind needs, where the money is taken from. */
const { all, one } = require('./db');
const { euro, date } = require('./format');
const { OBJECTS } = require('./model');
const { today } = require('./dates');
const { fail } = require('./errors');

const TO = ['payment', 'interest', 'transfer'];
const FROM = ['transfer', 'offset', 'refund'];
const CLAIMED = ['offset', 'guarantee_call'];
/** Here the money may lie with the tenant (savings book, pledge): an account is optional, a paper or note says where it is. */
const NO_ACCOUNT_NEEDED = ['savings_book', 'pledge'];

/** Fills the planned account where money comes in; accounts and claim of a counter booking are those of what it reverses. */
function movement(v) {
  if (v.booked_on > today()) throw fail('Gebucht am: nicht in der Zukunft');
  if (v.reverses) {
    const original = one('SELECT booked_on FROM deposit_movement WHERE id = ?', v.reverses);
    if (v.booked_on < original.booked_on) throw fail('Gebucht am: nicht vor der stornierten Buchung');
    return;
  }
  const d = one('SELECT * FROM deposit WHERE id = ?', v.deposit);
  const kind = OBJECTS.deposit_movement.fields.kind.values[v.kind];
  if (v.kind.startsWith('guarantee_') !== (d.kind === 'guarantee')) throw fail(`${kind} passt nicht zur Art der Kaution`);
  if (TO.includes(v.kind)) {
    if (!v.to_account && v.kind !== 'transfer') v.to_account = d.bank_account;
    if (!v.to_account) {
      if (v.kind === 'transfer' || !NO_ACCOUNT_NEEDED.includes(d.kind)) throw fail(`Auf-Konto: fehlt bei ${kind}`);
      if (!d.note && !d.document_ref && !v.note) throw fail('Ohne Konto bitte Beleg oder Notiz an der Kaution angeben (z. B. Sparbuch des Mieters)');
    }
  } else if (v.to_account) throw fail(`Auf-Konto: bei ${kind} nicht möglich`);
  if (FROM.includes(v.kind)) {
    // without a source account the money is taken from what has none recorded
    if (!v.from_account && one('SELECT coalesce(sum(amount), 0) AS s FROM deposit_ledger WHERE deposit = ? AND account IS NULL', d.id).s < v.amount_cents) throw fail(`Von-Konto: fehlt bei ${kind}`);
  } else if (v.from_account) throw fail(`Von-Konto: bei ${kind} nicht möglich`);
  if (v.from_account && v.from_account === v.to_account) throw fail('Von-Konto und Auf-Konto müssen verschieden sein');
  for (const id of [v.from_account, v.to_account].filter(Boolean)) {
    const a = one('SELECT number, valid_from, valid_from_estimated, valid_to FROM bank_account WHERE id = ?', id);
    // an estimated start is only pointed out (deposit hints)
    if ((a.valid_to && a.valid_to < v.booked_on) || (a.valid_from > v.booked_on && !a.valid_from_estimated)) {
      throw fail(`Das Konto ${a.number} galt am Buchungstag nicht (${a.valid_to && a.valid_to < v.booked_on ? `beendet am ${date(a.valid_to)}` : `gültig ab ${date(a.valid_from)}`}): Buchungsdatum oder Konto prüfen`);
    }
  }
  if (!CLAIMED.includes(v.kind)) { if (v.claim) throw fail('Einbehalt: nur bei Verrechnung oder Inanspruchnahme'); return; }
  const c = v.claim && one('SELECT * FROM deposit_claim WHERE id = ?', v.claim);
  if (!c || c.deposit !== d.id || c.status !== 'determined') throw fail(`${kind} nur auf einen festgestellten Einbehalt dieser Kaution`);
  const left = c.amount_cents + one('SELECT coalesce(sum(amount), 0) AS s FROM deposit_ledger WHERE claim = ?', c.id).s;
  if (v.amount_cents > left) throw fail(`${kind} höchstens in Höhe des Einbehalts, offen sind ${euro(left)}`);
}

const REASON_FIELDS = { arrears: 'arrears_cents', damage: 'damage_cents', utilities: 'utility_cents', other: 'other_cents' };

/** Fills the amounts of a new settlement with what holds now: balance, what is held back, what goes out and what is still owed. */
function settlement(v) {
  if (v.settled_on > today()) throw fail('Abgerechnet am: nicht in der Zukunft');
  if (v.reverses) return;
  const d = one('SELECT kind FROM deposit WHERE id = ?', v.deposit);
  if (d.kind === 'guarantee') throw fail('Eine Bürgschaft wird zurückgegeben, nicht abgerechnet');
  // the payout of the last settlement has to be booked first, else it would be promised twice
  for (const s of all(`SELECT s.number, s.payout_cents, s.created_at FROM deposit_settlement s WHERE s.deposit = ? AND s.reverses IS NULL AND s.payout_cents > 0
    AND NOT EXISTS (SELECT 1 FROM deposit_settlement r WHERE r.reverses = s.id)`, v.deposit)) {
    const paid = -one("SELECT coalesce(sum(e.amount), 0) AS s FROM deposit_effective e JOIN deposit_movement m ON m.id = e.movement WHERE e.deposit = ? AND e.kind = 'refund' AND m.created_at >= ?", v.deposit, s.created_at).s;
    if (paid < s.payout_cents) throw fail(`Die Auszahlung aus ${s.number} (${euro(s.payout_cents)}) ist noch nicht gebucht: erst die Rückzahlung buchen oder ${s.number} stornieren`, 409);
  }
  const balance = one('SELECT coalesce(sum(amount), 0) AS s FROM deposit_ledger WHERE deposit = ?', v.deposit).s;
  Object.assign(v, { balance_cents: balance, ...Object.fromEntries(Object.values(REASON_FIELDS).map((name) => [name, 0])) });
  let held = 0; let owed = 0;
  for (const c of all(`SELECT c.reason, c.status, c.amount_cents + coalesce((SELECT sum(amount) FROM deposit_ledger l WHERE l.claim = c.id), 0) AS open_cents
    FROM deposit_claim c WHERE c.deposit = ? AND c.archived_at IS NULL AND c.status <> 'released'`, v.deposit)) {
    v[REASON_FIELDS[c.reason]] += c.open_cents;
    held += c.open_cents;
    if (c.status === 'determined') owed += c.open_cents;
  }
  v.payout_cents = Math.max(0, balance - held);
  v.back_claim_cents = Math.max(0, owed - balance);
}

/** Rules of one row of the deposit objects. → message | null */
function problem(object, row) {
  if (object === 'deposit' && row.guarantor_ref && row.kind !== 'guarantee') return 'Bürge: nur bei einer Bürgschaft';
  if (object === 'deposit_claim' && row.reason === 'utilities' && !row.year) return 'Jahr: bei Nebenkosten angeben';
  return null;
}

module.exports = { movement, settlement, problem };
