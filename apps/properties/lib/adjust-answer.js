'use strict';
/** Taking a released letter back, and the answer to a notice of the tenant (§ 561 BGB). Both may have to reach BH Versand. */
const guarded = require('./refusals');
const apps = require('./apps');
const { one } = require('./db');
const { today } = require('./dates');
const { only } = require('./values');
const events = require('./events');
const { fail } = require('./errors');
const store = require('./adjust-store');
const term = require('./adjust-term');
const progress = require('./adjust-progress');
const { holdOf, lateOf } = require('./adjust-hold');

const SPECIAL_REASON = 'Sonderkündigung des Mieters (§ 561 BGB): die Erhöhung tritt nicht ein';

/** BH Versand takes a shipment back only while nothing of it has gone out. */
async function withdraw(row, user) {
  if (!row.shipment) return;
  try { await apps.post('dispatch', `/shipments/${row.shipment}/discard`, {}, user); } catch (e) {
    throw fail(`Die Sendung ${row.shipment} lässt sich in BH Versand nicht zurückziehen (${e.message}). Sie ist vielleicht schon unterwegs: Stand dort prüfen.`, 409, { code: 'shipment' });
  }
}

const monthOf = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date(iso)).slice(0, 7);
/** A release from an earlier month names dates that no longer fit: it is checked and released again. */
const stale = (row) => { const l = row.status === 'checked' && progress.letterOf(row); return !!l && monthOf(l.released_at) < today().slice(0, 7); };

/** States of BH Versand in which a delivery is, or may be, on its way. */
const OUT = ['läuft', 'gesendet', 'zugestellt', 'unklar', 'angehalten'];
/** A release from an earlier month against BH Versand: 'sent' (all of it is out), 'part' (only some), else null. */
async function outOf(row, user) {
  if (!row.shipment || !stale(row)) return null;
  const s = await apps.get('dispatch', `/shipments/${row.shipment}`, user);
  if (['Versendet', 'Zugestellt'].includes(s.status)) return 'sent';
  return (s.deliveries || []).some((d) => OUT.includes(d.state)) ? 'part' : null;
}
/** Part is out: it can neither be taken back nor released again. */
const partlyOut = async (row, user) => (await outOf(row, user)) === 'part';

/** input: { version, reason } */
async function discard(ref, input, user) {
  only(input, ['version', 'reason']);
  if (!String(input.reason || '').trim()) throw fail('Grund fehlt');
  const row = store.versioned(ref, input);
  const open = row.status === 'checked' && user.via !== 'api';
  const warnings = [];
  if (open) {
    try { await withdraw(row, user); } catch (e) {
      const out = await outOf(row, user);
      if (out === 'sent') throw fail(`Die Sendung ${row.shipment} ist ganz raus: erst im Versandfenster „Verschickt“ eintragen, dann verwerfen.`, 409, { code: 'shipment' });
      if (out !== 'part') throw e;
      warnings.push(`Ein Teil der Sendung ${row.shipment} ist schon raus: die Mieter informieren und die offene Sendung in BH Versand nicht mehr versenden.`);
    }
  }
  return { ...progress.discard(ref, input, user, open), warnings };
}

/** After the answer „not the special notice“: a position that was held back comes again. */
function proceed(row, user) {
  const next = store.update(row, { termination_answer: 'other' }, user);
  const agreement = one('SELECT * FROM agreement WHERE id = ?', next.agreement);
  if (holdOf(next, agreement, next.effective_on)) return next;
  return progress.settle(term.restore(next, 'keine Sonderkündigung', user), user);
}

/** input: { version, special: true | false } — a person only. */
async function termination(ref, input, user) {
  only(input, ['version', 'special']);
  if (typeof input.special !== 'boolean') throw fail('special: true oder false');
  const row = store.versioned(ref, input);
  const agreement = one('SELECT * FROM agreement WHERE id = ?', row.agreement);
  const late = row.status === 'effective' && !lateOf(row, agreement);
  if (!agreement.terminated_on || late || ['proposed', 'discarded'].includes(row.status)) throw fail('Dazu gibt es nichts zu beantworten', 409);
  const warnings = [];
  if (input.special && row.status === 'checked') {
    try { await withdraw(row, user); } catch (e) { warnings.push(e.message); }
  }
  const out = guarded(() => {
    const now = store.versioned(ref, input);
    events.add('rent_adjustment', now.id, user, { kind: 'change', field: 'termination', next: input.special ? 'Sonderkündigung' : 'keine Sonderkündigung' });
    if (!input.special) return proceed(now, user);
    // a booked month is corrected by a person in the tenant account; only the answer is kept
    if (term.booked(now)) {
      warnings.push('Für die neue Miete ist schon ein Soll gebucht: bitte im Mieterkonto und an den Vertragspositionen berichtigen.');
      return store.update(now, { termination_answer: 'special' }, user);
    }
    term.takeBack(now, user);
    return store.move(now, 'discarded', user, { termination_answer: 'special', discard_reason: SPECIAL_REASON, term_number: null }, SPECIAL_REASON);
  });
  return { ...out, warnings };
}

module.exports = { OUT, discard, termination, withdraw, stale, outOf, partlyOut };
