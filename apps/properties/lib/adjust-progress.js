'use strict';
/** What a person records after the letter: sent, received, the answer, taking back, discarding. */
const guarded = require('./refusals');
const { all, one, nowIso } = require('./db');
const events = require('./events');
const { only, validDay } = require('./values');
const { holdOf } = require('./adjust-hold');
const { today } = require('./dates');
const { euro, date } = require('./format');
const { fail } = require('./errors');
const cal = require('./adjust-calendar');
const rules = require('./adjust-rules');
const history = require('./adjust-history');
const store = require('./adjust-store');
const term = require('./adjust-term');

const dayFrom = (value, label) => {
  const day = String(value || today());
  if (!validDay(day) || day > today()) throw fail(`${label}: Datum als JJJJ-MM-TT, nicht in der Zukunft`);
  return day;
};
const berlin = (iso) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date(iso));
/** The latest release of a letter: nothing can have been sent before it. */
const letterOf = (row) => one('SELECT * FROM adjust_letter WHERE adjust = ? ORDER BY id DESC', row.id);
const releasedOn = (row) => { const l = letterOf(row); return l ? berlin(l.released_at) : null; };
function notBeforeRelease(row, day, label) {
  const released = releasedOn(row);
  if (released && day < released) throw fail(`${label}: nicht vor der Freigabe am ${date(released)}`);
}
const agreementOf = (row) => one('SELECT * FROM agreement WHERE id = ?', row.agreement);
function stop(row, effective) {
  const why = holdOf(row, agreementOf(row), effective);
  if (why) throw fail(why.message, 409, { code: why.code });
}

/** A day that has come turns consent or receipt into „Wirksam“. Inside a transaction. */
function settle(row, actor, now = today()) {
  const ready = row.term_number && ['delivered', 'consented', 'partly_consented'].includes(row.status);
  return ready && row.effective_on <= now && !holdOf(row, agreementOf(row), row.effective_on) ? store.move(row, 'effective', actor) : row;
}

function sent(ref, input, actor) {
  only(input, ['version', 'sent_on']);
  return guarded(() => {
    const row = store.versioned(ref, input);
    const day = dayFrom(input.sent_on, 'Verschickt am');
    notBeforeRelease(row, day, 'Verschickt am');
    return store.move(row, 'sent', actor, { sent_on: day });
  });
}

const termsOf = (row) => all('SELECT * FROM term WHERE agreement = ? AND kind = ? AND unit IS ? AND archived_at IS NULL', row.agreement, row.term_kind, row.unit);

/** Months from receipt to effect: fixed by statute, from the calculation (§ 559b Abs. 2 BGB) or a rule with its source. */
function monthsOf(row, day) {
  if (row.type === 'comparable') return 3;
  if (row.type === 'index') return 2;
  if (row.type === 'agreement') return null;
  if (row.type === 'modernization') return JSON.parse(row.calc).effect_months;
  const rule = rules.ruleFor('effect_advance', '*', day);
  if (!rule) throw fail('Regel zur Wirkungsfrist prüfen', 409, { code: 'blocked' });
  return rule.value;
}

/** The day of receipt fixes effect and deadlines (§§ 557b, 558b BGB). */
function deadlines(row, received) {
  const out = { received_on: received };
  const months = monthsOf(row, received);
  if (months) out.effective_on = cal.monthStart(received, months);
  else if (row.effective_on <= received) out.effective_on = cal.monthStart(received, 1);
  // an index declaration received within the year takes effect only after it
  const since = row.type === 'index' && history.lastChange(termsOf(row), received);
  if (since) out.effective_on = cal.latest(out.effective_on, cal.nextFirst(cal.after(since, 12)));
  if (row.type === 'comparable') Object.assign(out, { consent_until: cal.consentEnd(received), sue_until: cal.monthEnd(received, 5) });
  return out;
}

/** What the letter promised for a receipt in its own month, against what the real receipt gives. */
function differences(row, next) {
  const l = letterOf(row);
  if (!l) return [];
  const said = JSON.parse(l.content);
  const out = [];
  if (said.effective_on && next.effective_on && said.effective_on !== next.effective_on) out.push(`Im Brief steht als Wirkung bei rechtzeitigem Zugang der ${date(said.effective_on)}; durch den Zugang gilt der ${date(next.effective_on)}.`);
  if (next.consent_until && said.consent_until && said.consent_until !== next.consent_until) out.push(`Die Zustimmungsfrist endet nicht am ${date(said.consent_until)}, sondern am ${date(next.consent_until)}.`);
  return out;
}

/** A request before the year was over is void (§ 558 Abs. 1 S. 2 BGB). */
function tooEarly(row, received) {
  if (row.type !== 'comparable') return null;
  const since = history.lastChange(termsOf(row), received);
  return since && received < cal.after(since, 12) ? `Das Verlangen ging vor Ablauf eines Jahres seit dem ${date(since)} zu und ist unwirksam: bitte verwerfen und neu stellen.` : null;
}

function receipt(ref, input, actor) {
  only(input, ['version', 'received_on']);
  return guarded(() => {
    let row = store.versioned(ref, input);
    const received = dayFrom(input.received_on, 'Zugegangen am');
    notBeforeRelease(row, received, 'Zugegangen am');
    if (row.status === 'checked') row = store.move(row, 'sent', actor, { sent_on: received });
    if (row.sent_on && received < row.sent_on) throw fail('Zugegangen am: nicht vor dem Versand');
    const early = tooEarly(row, received);
    if (early) throw fail(early, 409, { code: 'too_early' });
    const next = deadlines(row, received);
    stop(row, next.effective_on);
    const warnings = differences(row, next);
    row = store.move(row, 'delivered', actor, next, `Zugang am ${date(received)}`);
    // without a consent the declaration itself changes the amount
    if (!store.CONSENT.includes(row.type)) row = settle(store.update(row, { term_number: term.apply(row, row.new_cents, actor) }, actor), actor);
    return { ...row, warnings };
  });
}

/** What a receipt on this day would set, before it is entered. Reads only. */
function outlook(ref, day) {
  const row = store.rowOf(ref);
  const received = dayFrom(day, 'Zugegangen am');
  notBeforeRelease(row, received, 'Zugegangen am');
  const early = tooEarly(row, received);
  const next = deadlines(row, received);
  const held = holdOf(row, agreementOf(row), next.effective_on);
  return { ...next, effective_on: next.effective_on || row.effective_on, blocked: early || held?.message || null, warnings: differences(row, next) };
}

/** input: { version, outcome: full | partial | rejected, consented_cents, consent_on } */
function consent(ref, input, actor) {
  only(input, ['version', 'outcome', 'consented_cents', 'consent_on']);
  return guarded(() => {
    const row = store.versioned(ref, input);
    if (!store.CONSENT.includes(row.type)) throw fail('Diese Art braucht keine Zustimmung', 409);
    if (!['delivered', 'rejected', 'expired'].includes(row.status)) throw fail(`In „${store.STATUS[row.status]}“ lässt sich keine Zustimmung eintragen`, 409, { code: 'transition' });
    const day = dayFrom(input.consent_on, 'Antwort vom');
    if (day < row.received_on) throw fail(`Antwort vom: nicht vor dem Zugang am ${date(row.received_on)}`);
    if (input.outcome === 'rejected') return store.move(row, 'rejected', actor, { consent_on: day });
    if (!['full', 'partial'].includes(input.outcome)) throw fail('outcome: full, partial oder rejected');
    const partial = input.outcome === 'partial';
    const cents = partial ? input.consented_cents : row.new_cents;
    const [low, high] = [row.old_cents, row.new_cents].sort((x, y) => x - y);
    if (partial && !(Number.isSafeInteger(cents) && cents > low && cents < high)) throw fail(`consented_cents: zwischen ${euro(low)} und ${euro(high)}`);
    stop(row, row.effective_on);
    const next = store.move(row, partial ? 'partly_consented' : 'consented', actor, { consent_on: day, consented_cents: cents }, euro(cents));
    return settle(store.update(next, { term_number: term.apply(next, cents, actor) }, actor), actor);
  });
}

/** Takes the new position back: a consent goes back to „Zugegangen“, everything else is discarded. */
function undo(ref, input, actor) {
  only(input, ['version']);
  return guarded(() => {
    const row = store.versioned(ref, input);
    if (!row.term_number) throw fail('Es gibt nichts rückgängig zu machen', 409);
    term.takeBack(row, actor);
    const cleared = { term_number: null, consented_cents: null, consent_on: null, rest_closed_at: null };
    return store.CONSENT.includes(row.type) ? store.move(row, 'delivered', actor, cleared, 'rückgängig') : store.move(row, 'discarded', actor, { ...cleared, discard_reason: 'Rückgängig gemacht' });
  });
}

/** Tools may discard a proposal; everything further only a person. withdrawn: the shipment is taken back in BH Versand. */
function discard(ref, input, actor, withdrawn = false) {
  only(input, ['version', 'reason']);
  const reason = String(input.reason || '').trim().slice(0, 500);
  if (!reason) throw fail('Grund fehlt');
  return guarded(() => {
    const row = store.versioned(ref, input);
    if (actor.via === 'api' && row.status !== 'proposed') throw fail('Werkzeuge verwerfen nur Vorschläge; alles Weitere macht eine Person in der App', 403);
    if (row.status === 'effective') throw fail('Eine wirksame Anpassung wird nicht verworfen, sondern rückgängig gemacht', 409);
    if (row.status === 'checked' && row.shipment && !withdrawn) throw fail(`Zuerst die Sendung ${row.shipment} in BH Versand zurückziehen`, 409, { code: 'shipment' });
    term.takeBack(row, actor);
    return store.move(row, 'discarded', actor, { discard_reason: reason, term_number: null }, reason);
  });
}

/** input: { version } — the part that was not consented to is settled: no more reminders for the deadline to sue. */
function restSettled(ref, input, actor) {
  only(input, ['version']);
  return guarded(() => {
    const row = store.versioned(ref, input);
    const open = row.type === 'comparable' && (['rejected', 'expired'].includes(row.status) || (row.consented_cents !== null && row.consented_cents < row.new_cents));
    if (!open || row.rest_closed_at) throw fail('Es ist kein Rest offen', 409);
    events.add('rent_adjustment', row.id, actor, { kind: 'change', field: 'rest', next: 'erledigt' });
    return store.update(row, { rest_closed_at: nowIso() }, actor);
  });
}

module.exports = { notBeforeRelease, dayFrom, letterOf, outlook, sent, receipt, consent, undo, discard, restSettled, settle, deadlines };
