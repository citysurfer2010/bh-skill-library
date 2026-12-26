'use strict';
/**
 * BH Finanzen may delete a booking or bring it again under a new number (account renamed, file imported). Stored bookings are
 * compared with every successful fetch; nothing is changed by itself: what is gone is shown, its replacement waits for a person.
 */
const { all, one, run } = require('./db');
const { addDays } = require('./dates');
const { date, euro } = require('./format');
const { numberOf } = require('./ledger-common');

const get = (key) => one('SELECT value FROM ledger_state WHERE key = ?', key)?.value || null;
const put = (key, value) => run('INSERT INTO ledger_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);

/** → Map payment id → 'missing' | 'changed', of every account fetched so far */
const gone = () => new Map(all("SELECT value FROM ledger_state WHERE key LIKE 'gone:%'").flatMap((r) => JSON.parse(r.value)));
const replacementOf = (paymentId) => Number(get(`replaces:${paymentId}`)) || null;
const waits = (paymentId) => !!replacementOf(paymentId) || gone().has(paymentId);

/** Inside a transaction, before the new bookings are stored. → (id, row) to call for each newly stored one */
function compare({ bookings, fetched = [] }) {
  const lost = new Map();
  for (const { account, from } of fetched) {
    const now = new Map(bookings.filter((b) => b.account === account).map((b) => [String(b.item.id), b.item]));
    const list = all("SELECT * FROM ledger_payment WHERE source = 'bank' AND account = ? AND booked_on >= ? ORDER BY id", account, from).flatMap((p) => {
      const item = now.get(p.finance_id);
      if (!item) return [[p.id, 'missing', p]];
      return item.amount_cents !== p.amount_cents || item.booked_on !== p.booked_on ? [[p.id, 'changed', p]] : [];
    });
    put(`gone:${account}`, JSON.stringify(list.map(([id, why]) => [id, why])));
    lost.set(account, list.filter(([, why]) => why === 'missing').map(([, , p]) => p));
  }
  const used = new Set(all("SELECT value FROM ledger_state WHERE key LIKE 'replaces:%'").map((r) => Number(r.value)));
  return (id, row) => {
    const old = (lost.get(row.account) || []).find((p) => !used.has(p.id) && p.amount_cents === row.amount_cents && p.booked_on >= addDays(row.booked_on, -3) && p.booked_on <= addDays(row.booked_on, 3));
    if (!old) return;
    used.add(old.id);
    put(`replaces:${id}`, String(old.id));
  };
}

/** Money going out that may be a returned payment, even from a sender nobody knows: by its words or by an amount that came in. */
const looksReturned = (row) => /r(?:ü|ue)cklast|r(?:ü|ue)ckgabe|retoure/i.test(row.text)
  || !!one("SELECT 1 FROM ledger_payment WHERE account = ? AND amount_cents = ? AND booked_on BETWEEN ? AND ?", row.account, -row.amount_cents, addDays(row.booked_on, -60), row.booked_on);

/** What the list of payments says about one. */
function marksOf(p) {
  const old = replacementOf(p.id);
  const why = gone().get(p.id);
  return { ...(why ? { bank_state: why } : {}), ...(old ? { replaces: numberOf('payment', old) } : {}) };
}

/** Hints of one account: a booking counted here that BH Finanzen no longer has like this. */
function noticesOf(a, state) {
  const lost = gone();
  return state.shares.filter((s) => lost.has(s.payment)).map((s) => ({ severity: 'warning', code: 'bank_missing',
    text: `${numberOf('payment', s.payment)} vom ${date(s.booked_on)} über ${euro(s.amount_cents)} ist in BH Finanzen ${lost.get(s.payment) === 'missing' ? 'nicht mehr vorhanden' : 'geändert'}. Bitte prüfen und die Zuordnung gegebenenfalls lösen.` }));
}

module.exports = { compare, waits, looksReturned, marksOf, noticesOf, replacementOf };
