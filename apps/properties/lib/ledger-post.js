'use strict';
/**
 * The Sollstellung: every month from the start of the ledger to the current one, never a future one. What is booked is compared with
 * what the data say now; a difference is countered and booked again. The slot keys and a trigger make a second run add nothing.
 */
const { all, run, nowIso, getDb } = require('./db');
const { today } = require('./dates');
const { euro } = require('./format');
const cal = require('./ledger-calendar');
const soll = require('./ledger-soll');
const statements = require('./ledger-statements');
const { settingsOf, isSetUp, counts, liveItems, countedItems, reverseItem, insert, stamp } = require('./ledger-common');

const SYNCED = /^[mro]:/;

/** Everything the monthly run owns → Map slot → row */
function wanted(a, now) {
  const { ledger_from, opening_cents, opening_note } = settingsOf(a);
  const out = new Map();
  const terms = soll.termsOf(a); const reductions = soll.reductionsOf(a);
  for (const month of cal.monthsBetween(ledger_from, cal.monthOf(now))) for (const r of soll.monthRows(a, month, terms, reductions).rows) out.set(r.slot, r);
  if (opening_cents && ledger_from <= cal.monthOf(now)) {
    const day = cal.firstOf(ledger_from);
    out.set(`o:${a.id}`, { slot: `o:${a.id}`, class: 'opening', kind: 'opening', month: ledger_from, date: day, due_on: day, amount_cents: opening_cents, source: 'opening', text: `Anfangssaldo${opening_note ? `: ${opening_note}` : ''}` });
  }
  return out;
}

const same = (item, row) => item.amount_cents === row.amount_cents && item.due_on === row.due_on && (item.source !== 'opening' || item.text === row.text);

/** A deposit offset whose movement was reversed in the deposit account is taken back here as well. */
function dropReversedOffsets(a, actor) {
  const gone = all(`SELECT b.* FROM ledger_booking b WHERE b.agreement = ? AND b.type = 'deposit_offset' AND b.cancelled_at IS NULL
    AND EXISTS (SELECT 1 FROM deposit_movement m WHERE m.reverses = json_extract(b.data, '$.movement_id'))`, a.id);
  for (const b of gone) {
    for (const item of liveItems(a.id).filter((i) => i.booking === b.id)) reverseItem(item, actor, 'Die Verrechnung wurde im Kautionskonto storniert');
    run('UPDATE ledger_booking SET cancelled_at = ?, cancelled_by = ?, cancel_reason = ? WHERE id = ?', nowIso(), actor.email, 'Die Verrechnung wurde im Kautionskonto storniert', b.id);
  }
}

/** A confirmed credit against the opening balance goes when what it refers to is gone. */
function dropOpeningOffsets(a, actor, opening) {
  const counted = countedItems(a);
  for (const b of all("SELECT * FROM ledger_booking WHERE agreement = ? AND type = 'opening_offset' AND cancelled_at IS NULL", a.id)) {
    const items = counted.filter((i) => i.booking === b.id);
    if (items.length && b.amount_cents <= (opening.get(JSON.parse(b.data).year) || 0)) continue;
    const reason = 'Der Bezug im Anfangssaldo oder in der Abrechnung besteht nicht mehr';
    for (const item of liveItems(a.id).filter((i) => i.booking === b.id)) reverseItem(item, actor, reason);
    run('UPDATE ledger_booking SET cancelled_at = ?, cancelled_by = ?, cancel_reason = ? WHERE id = ?', nowIso(), actor.email, reason, b.id);
  }
}

/** One account on its own: its failure is kept with it and holds nobody else up. → { created, reversed } | { failed } */
function postAlone(a, actor) {
  const db = getDb(); const key = `failed:${a.id}`;
  db.exec('SAVEPOINT ledger_account');
  try {
    const out = post(a, actor);
    db.exec('RELEASE ledger_account');
    run('DELETE FROM ledger_state WHERE key = ?', key);
    return out;
  } catch (e) {
    db.exec('ROLLBACK TO ledger_account'); db.exec('RELEASE ledger_account');
    run('INSERT INTO ledger_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, e.message);
    console.error(`[properties] Mieterkonten ${a.number}: ${e.message}`);
    return { failed: e.message };
  }
}

/** Inside a transaction. → { created, reversed } */
function post(a, actor, now = today()) {
  const out = { created: 0, reversed: 0 };
  if (!counts(a) || !isSetUp(a)) return out;
  dropReversedOffsets(a, actor);
  const want = wanted(a, now);
  const have = new Map(liveItems(a.id).filter((i) => SYNCED.test(i.slot || '')).map((i) => [i.slot, i]));
  const was = new Map();
  for (const [slot, item] of have) {
    const row = want.get(slot);
    if (row && same(item, row)) continue;
    reverseItem(item, actor, row ? `Neu berechnet: ${euro(row.amount_cents)} statt ${euro(item.amount_cents)}${row.due_on !== item.due_on ? ', neue Fälligkeit' : ''}` : 'Entfällt nach geänderten Angaben');
    was.set(slot, item); have.delete(slot); out.reversed += 1;
  }
  for (const [slot, row] of want) {
    if (have.has(slot)) continue;
    const old = was.get(slot);
    insert('ledger_item', { agreement: a.id, ...row, reason: old ? `Neu berechnet nach geänderten Angaben (vorher ${euro(old.amount_cents)})` : null, ...stamp(actor) });
    out.created += 1;
  }
  const booked = statements.post(a, actor);
  out.created += booked.created; out.reversed += booked.reversed;
  dropOpeningOffsets(a, actor, booked.opening);
  return out;
}

module.exports = { post, postAlone, wanted };
