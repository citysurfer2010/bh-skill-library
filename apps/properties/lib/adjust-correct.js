'use strict';
/**
 * The way back for what a person entered by mistake: the day of dispatch or receipt, as long as no answer is entered, and the
 * waiver of the rest. Status changes go through store.move; every step is in the history. A booked month is never touched.
 */
const guarded = require('./refusals');
const events = require('./events');
const { only } = require('./values');
const { one } = require('./db');
const { date } = require('./format');
const { fail } = require('./errors');
const store = require('./adjust-store');
const term = require('./adjust-term');
const progress = require('./adjust-progress');
const apps = require('./apps');
const { OUT } = require('./adjust-answer');

/** Why „sent“ cannot be taken back: BH Versand has, or may have, sent it, or cannot be asked. → sentence | null */
async function refusal(row, user) {
  if (!row.shipment) return null;
  let s = null;
  try { s = await apps.get('dispatch', `/shipments/${row.shipment}`, user); } catch { /* said below */ }
  if (!Array.isArray(s?.deliveries)) return `BH Versand ist nicht erreichbar: ob die Sendung ${row.shipment} raus ist, lässt sich nicht prüfen. Deshalb bleibt der Versand eingetragen.`;
  const out = s.deliveries.filter((d) => OUT.includes(d.state));
  if (!out.length && !['Versendet', 'Zugestellt'].includes(s.status)) return null;
  const first = out.map((d) => d.sent_at).filter(Boolean).sort()[0];
  if (!first) return `Die Sendung ${row.shipment} ist in BH Versand unterwegs, angehalten oder unklar und lässt sich nicht zurücknehmen.`;
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date(first));
  return `Die Sendung ${row.shipment} ist am ${date(day)} rausgegangen und lässt sich nicht zurücknehmen.`;
}

/** For the page: whether the way back is offered at all. */
const takeBackSent = async (ref, user) => ({ refusal: await refusal(store.rowOf(ref), user) });

/** input: { version, sent_on: day | null (it did not go out after all) } */
async function sent(ref, input, actor) {
  only(input, ['version', 'sent_on']);
  if (input.sent_on === null) {
    const row = store.versioned(ref, input);
    const why = row.status === 'sent' && (await refusal(row, actor));
    if (why) throw fail(why, 409, { code: 'shipment' });
  }
  return guarded(() => {
    const row = store.versioned(ref, input);
    if (row.status !== 'sent') throw fail(`In „${store.STATUS[row.status]}“ lässt sich der Versand nicht berichtigen`, 409, { code: 'transition' });
    if (input.sent_on === null) return store.move(row, 'checked', actor, { sent_on: null }, `Versand am ${date(row.sent_on)} zurückgenommen`);
    const day = progress.dayFrom(input.sent_on, 'Verschickt am');
    progress.notBeforeRelease(row, day, 'Verschickt am');
    events.add('rent_adjustment', row.id, actor, { kind: 'change', field: 'sent_on', old: row.sent_on, next: day });
    return store.update(row, { sent_on: day }, actor);
  });
}

/**
 * input: { version, received_on: day | null (it has not arrived) }. The deadlines and the new position of the wrong day are taken
 * back, then the right day is entered like a first one. All of it or nothing.
 */
async function receipt(ref, input, actor) {
  only(input, ['version', 'received_on']);
  // a letter handed over in person was sent on the day it arrived and that day moves along; a day of BH Versand never does
  const found = store.versioned(ref, input);
  const earlier = !!input.received_on && found.sent_on === found.received_on && input.received_on < found.sent_on;
  const carry = earlier && !(await refusal(found, actor));
  return guarded(() => {
    const row = store.versioned(ref, input);
    const answered = !!row.consent_on || row.consented_cents !== null;
    if (!['delivered', 'expired', 'effective'].includes(row.status) || answered) {
      const how = row.status === 'rejected' ? ', der Zugang bleibt so' : ': erst „Rückgängig machen“';
      throw fail(answered ? `Die Antwort des Mieters ist schon eingetragen${how}` : `In „${store.STATUS[row.status]}“ lässt sich der Zugang nicht berichtigen`, 409, { code: 'transition' });
    }
    // another letter of this tenancy already names a total that rests on this receipt
    const other = one("SELECT number, status FROM adjust WHERE agreement = ? AND id <> ? AND status IN ('checked', 'sent') ORDER BY id", row.agreement, row.id);
    if (other) throw fail(`${other.number} zum selben Vertrag ist ${other.status === 'sent' ? 'verschickt' : 'freigegeben'} und baut auf diesem Zugang auf: erst den Zugang von ${other.number} eintragen oder ${other.number} verwerfen.`, 409, { code: 'open' });
    // throws while a month of the new amount is booked
    term.takeBack(row, actor);
    const letter = progress.letterOf(row);
    const promised = letter && JSON.parse(letter.content).effective_on;
    const day = input.received_on === null ? null : progress.dayFrom(input.received_on, 'Zugegangen am');
    const sentOn = carry ? day : row.sent_on;
    const back = store.move(row, 'sent', actor, { received_on: null, consent_until: null, sue_until: null, term_number: null, rest_closed_at: null, sent_on: sentOn, effective_on: promised || row.effective_on },
      `Zugang am ${date(row.received_on)} zurückgenommen`);
    return day ? progress.receipt(ref, { version: back.version, received_on: day }, actor) : back;
  });
}

/** input: { version } */
function restReopen(ref, input, actor) {
  only(input, ['version']);
  return guarded(() => {
    const row = store.versioned(ref, input);
    if (!row.rest_closed_at) throw fail('Es ist kein Verzicht eingetragen', 409);
    events.add('rent_adjustment', row.id, actor, { kind: 'change', field: 'rest', next: 'wieder offen' });
    return store.update(row, { rest_closed_at: null }, actor);
  });
}

module.exports = { sent, takeBackSent, receipt, restReopen };
