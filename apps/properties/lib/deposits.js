'use strict';
/** The one action on movements and settlements: a counter booking with a reference. Nothing is changed or removed. */
const records = require('./records');
const { one } = require('./db');
const { resolve, only } = require('./values');
const { OBJECTS } = require('./model');
const { today } = require('./dates');
const { fail } = require('./errors');

function reverse(ref, input, actor) {
  only(input, ['booked_on', 'note']);
  return records.guarded(() => {
    const m = resolve('deposit_movement', ref);
    if (m.reverses) throw fail('Eine Gegenbuchung lässt sich nicht stornieren; die Bewegung neu buchen', 409);
    const counter = one('SELECT number FROM deposit_movement WHERE reverses = ?', m.id);
    if (counter) throw fail(`${m.number} ist schon storniert (${counter.number})`, 409);
    const same = Object.fromEntries(['deposit', 'kind', 'amount_cents', 'from_account', 'to_account', 'claim'].map((k) => [k, m[k]]));
    return records.create('deposit_movement', { ...same, booked_on: input.booked_on || today(), note: input.note, reverses: m.id }, actor);
  });
}

/** The storno of a settlement repeats its amounts and says why. */
function reverseSettlement(ref, input, actor) {
  only(input, ['note']);
  return records.guarded(() => {
    const made = resolve('deposit_settlement', ref);
    if (made.reverses) throw fail('Ein Storno lässt sich nicht stornieren; neu abrechnen', 409);
    const counter = one('SELECT number FROM deposit_settlement WHERE reverses = ?', made.id);
    if (counter) throw fail(`${made.number} ist schon storniert (${counter.number})`, 409);
    if (!String(input.note || '').trim()) throw fail('Grund für das Storno fehlt');
    const same = Object.fromEntries(Object.entries(OBJECTS.deposit_settlement.fields).filter(([, d]) => d.server).map(([name]) => [name, made[name]]));
    return records.create('deposit_settlement', { ...same, deposit: made.deposit, settled_on: today(), note: input.note, reverses: made.id }, actor);
  });
}

module.exports = { reverse, reverseSettlement };
