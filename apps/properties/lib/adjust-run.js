'use strict';
/** The daily run: proposals, statuses that follow from the calendar, actions for deadlines. It never sends anything. */
const { all, one, run } = require('./db');
const guarded = require('./refusals');
const apps = require('./apps');
const people = require('./people');
const { today } = require('./dates');
const { only } = require('./values');
const facts = require('./adjust-facts');
const store = require('./adjust-store');
const { settle } = require('./adjust-progress');
const term = require('./adjust-term');
const { holdOf } = require('./adjust-hold');
const { due } = require('./adjust-due');

const SYSTEM = { email: 'system', via: 'run' };
const running = (now) => all('SELECT * FROM agreement WHERE archived_at IS NULL AND coalesce(draft, 0) = 0 AND (end_on IS NULL OR end_on >= ?) ORDER BY id', now);

/** A proposal of the run follows the data: updated, or discarded once its grounds are gone. */
function refresh(row, calc, out) {
  if (!calc?.possible) {
    store.move(row, 'discarded', SYSTEM, { discard_reason: `Voraussetzungen entfallen: ${calc?.blockers.join(' ') || 'keine Grundlage'}`, basis_key: null });
    out.discarded += 1;
  } else if (calc.new_cents !== row.new_cents || calc.old_cents !== row.old_cents || (calc.positions && JSON.stringify(calc.positions) !== row.positions)) {
    const kept = JSON.parse(row.calc);
    store.update(row, { old_cents: calc.old_cents, new_cents: calc.new_cents, effective_on: calc.effective_on, basis_key: calc.basis_key, positions: calc.positions ? JSON.stringify(calc.positions) : null, calc: JSON.stringify({ ...kept, lines: calc.lines, notes: calc.notes, base: calc.base || null, index: calc.index || null }) }, SYSTEM);
  } else if (calc.effective_on !== row.effective_on) store.update(row, { effective_on: calc.effective_on, calc: JSON.stringify({ ...JSON.parse(row.calc), lines: calc.lines }) }, SYSTEM);
}

function propose(a, now, out) {
  const f = facts.factsOf(a, now);
  for (const type of facts.typesOf(f).filter((t) => t !== 'step')) {
    const calc = facts.calculate(f, type);
    const open = calc ? store.openFor(a.id, calc) : one("SELECT * FROM adjust WHERE agreement = ? AND type = ? AND status = 'proposed'", a.id, type);
    if (open) {
      if (open.status === 'proposed' && open.origin === 'run' && open.type === type) refresh(open, calc, out);
    } else if (calc?.possible && calc.send_from <= now && !store.known(a.id, calc.basis_key)) {
      store.insert(a, type, calc, { origin: 'run' }, SYSTEM);
      out.proposed += 1;
    }
  }
}

/** One sent adjustment on a day: held while the tenancy ends, put back once that is withdrawn or corrected. A booked month stays. */
function follow(id, now, out) {
  let row = store.rowOf(id);
  const a = one('SELECT * FROM agreement WHERE id = ?', row.agreement);
  // an answer belongs to the notice it was given for
  if (!a.terminated_on && row.termination_answer) row = store.update(row, { termination_answer: null }, SYSTEM);
  const why = holdOf(row, a, row.effective_on);
  if (why) {
    // a position changed by hand stays; the action asks a person
    if (row.term_number && !term.booked(row) && !term.touched(row)) row = term.hold(row, why.message, SYSTEM);
  } else {
    row = settle(term.restore(row, 'Kündigung oder Mietende zurückgenommen oder berichtigt', SYSTEM), SYSTEM, now);
    if (row.status === 'effective') { out.effective += 1; return; }
  }
  if (row.status === 'delivered' && row.consent_until && row.consent_until < now) { store.move(row, 'expired', SYSTEM); out.expired += 1; }
}

/** Statuses the calendar decides; one failure does not stop the others. */
function calendar(now, out) {
  for (const row of all("SELECT x.* FROM adjust x JOIN agreement a ON a.id = x.agreement WHERE x.status = 'proposed' AND x.origin = 'run' AND (a.end_on < ? OR a.archived_at IS NOT NULL)", now)) guarded(() => refresh(row, null, out));
  for (const row of all("SELECT * FROM adjust WHERE status IN ('delivered', 'consented', 'partly_consented')")) {
    try { guarded(() => follow(row.id, now, out)); } catch (e) { out.failed.push({ adjustment: row.number, message: e.message }); }
  }
}

/** BH Versand says whether a handed over letter went out. */
async function watch(user, out) {
  for (const row of all("SELECT * FROM adjust WHERE status = 'checked' AND shipment IS NOT NULL")) {
    try {
      const s = await apps.get('dispatch', `/shipments/${row.shipment}`, user);
      if (!['Versendet', 'Zugestellt'].includes(s.status)) continue;
      const day = (s.deliveries || []).map((d) => d.sent_at).filter(Boolean).sort().pop();
      guarded(() => store.move(store.rowOf(row.id), 'sent', SYSTEM, { sent_on: String(day || today()).slice(0, 10) }));
      out.sent += 1;
    } catch (e) { console.error(`[properties] Mietanpassung ${row.number}: ${e.message}`); }
  }
}

/** Once per key: a case with an action in BH Vorgänge. A failure is tried again at the next run. */
async function raise(what, user, out) {
  if (one('SELECT 1 FROM adjust_action WHERE key = ?', what.key)) return;
  try {
    const c = await apps.post('cases', '/cases', { title: what.title, type: 'other', assignee_kind: 'me', description: what.detail, external_key: `rent-adjust:${what.key}`, due_on: what.due }, user);
    if (!c.tasks?.open?.length) await apps.post('cases', `/cases/${c.number}/tasks`, { kind: 'link', title: what.title, detail: what.detail, url: what.url, due_on: what.due }, user);
    run('INSERT OR IGNORE INTO adjust_action (key, case_ref, created_at) VALUES (?, ?, ?)', what.key, c.number, new Date().toISOString());
    out.actions += 1;
  } catch (e) { console.error(`[properties] Aktion ${what.key}: ${e.message}`); }
}

async function tick(user, now = today()) {
  const out = { proposed: 0, discarded: 0, effective: 0, expired: 0, sent: 0, actions: 0, failed: [] };
  for (const a of running(now)) {
    try { guarded(() => propose(a, now, out)); } catch (e) { out.failed.push({ agreement: a.number, message: e.message }); }
  }
  calendar(now, out);
  if (user) {
    await watch(user, out);
    for (const what of due(now)) await raise(what, user, out);
  }
  return out;
}

/** The run on request (tool and page); it proposes and reports only. */
async function runNow(input, user) {
  only(input, []);
  return tick(user);
}

function start() {
  const go = () => {
    const email = people.admins()[0]?.email;
    tick(email ? { email } : null).catch((e) => console.error('[properties] Mietanpassungen:', e.message));
  };
  setTimeout(go, 40_000).unref();
  setInterval(go, 6 * 3600_000).unref();
}

module.exports = { tick, runNow, start, due };
