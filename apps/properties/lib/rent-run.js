'use strict';
/**
 * Once a day between 9 and 18 o'clock Berlin, only while switched on: every stage within the lead time is handed to BH Versand,
 * which sends exactly the text this app hands out for the claimed stage (lib/rent-notice-route).
 */
const apps = require('./apps');
const clock = require('./clock');
const settings = require('./rent-settings');
const steps = require('./rent-steps');
const notices = require('./rent-notices');
const actions = require('./rent-actions');
const { factsOf } = require('./rent-facts');
const attempts = require('./rent-attempts');
const { setTimeout: sleep } = require('timers/promises');
const { addDays } = require('./dates');

const inWindow = () => { const { hour } = clock.berlin(); return hour >= 9 && hour < 18; };
const isDue = (group, today, leadDays) => group.date > today && addDays(group.date, -leadDays) <= today;
const urlOf = (group) => `/properties/agreements/${group.agreement.number}`;

const whatOf = (group) => ({ agreement: group.agreement.id, number: group.agreement.number, date: group.date, url: urlOf(group) });
const RETRY_MS = () => Number(process.env.BH_RENT_RETRY_MS ?? 5000);

/** A neighbour app may just be restarting: one more try after a moment. */
async function twice(work, failed) {
  const out = await work().catch((e) => ({ thrown: e }));
  if (!out.thrown && !failed(out)) return out;
  await sleep(RETRY_MS());
  return work().catch((e) => ({ thrown: e }));
}

/** BH Versand or BH Kontakte away: noted for the list, a person is told in time. */
async function missed(group, today, note, user) {
  if (attempts.missed(group, today, note)) await actions.raise({ ...whatOf(group), code: 'unreachable', detail: `${note} Seit Tagen kein Versand möglich oder die Stufe beginnt bald: bitte prüfen.` }, user);
}

/** Once per content: after a change the person is asked again. */
const askToConfirm = (group, facts, user) => actions.raise({ ...whatOf(group), code: `confirm-${facts.fingerprint.slice(0, 10)}`,
  detail: 'Bitte die E-Mail ansehen und bestätigen, sonst geht sie nicht raus.', url: `/properties/rent-steps?step=${encodeURIComponent(group.key)}` }, user);

const isOpen = (group) => !group.block && !notices.changedSince(group) && !['sent', 'unclear', 'discarded'].includes(notices.stateOf(group)?.state);

/** Still not confirmed 14 days before the planned day of sending: an action. */
async function remind(today, groups, leadDays, user) {
  for (const group of groups.filter((g) => addDays(g.date, -leadDays - 14) <= today && isOpen(g))) {
    const facts = await factsOf(group, today, user);
    if (facts.code === 'confirm') await askToConfirm(group, facts, user);
  }
}

async function handle(group, today, user) {
  const what = whatOf(group);
  const changed = notices.changedSince(group);
  if (group.stages.every((s) => notices.stateOf({ stages: [s] })?.state === 'sent') && !changed) return 'done';
  if (changed || group.block) {
    await actions.raise({ ...what, code: changed ? 'changed' : 'blocked', detail: changed || group.block }, user);
    return 'blocked';
  }
  const facts = await twice(() => factsOf(group, today, user), (f) => f.code === 'contacts');
  if (facts.thrown) throw facts.thrown;
  if (facts.code !== 'contacts') attempts.readable(group.agreement.id, group.date);
  if (facts.code) {
    if (facts.code === 'contacts') await missed(group, today, facts.problem, user);
    else if (facts.code === 'confirm') await askToConfirm(group, facts, user);
    else {
      const url = facts.code === 'no_email' ? `/dispatch/new${facts.contact ? `?contact=${facts.contact}` : ''}` : what.url;
      await actions.raise({ ...what, code: facts.code, detail: facts.problem, url }, user);
    }
    return facts.code;
  }
  if (!notices.claim(group, facts)) return 'taken';
  const out = await twice(() => apps.post('dispatch', '/rent-notices', { key: group.key }, user, 130_000), () => false);
  if (out.thrown) {
    // no answer: the claim stays, the next run asks again and BH Versand knows whether it went out
    notices.record(group, { state: 'sending', note: out.thrown.message });
    await missed(group, today, out.thrown.message, user);
    return 'no_answer';
  }
  attempts.clear(group.agreement.id, group.date);
  const state = ['sent', 'failed', 'unclear', 'discarded'].includes(out.state) ? out.state : 'unclear';
  notices.record(group, { state, shipment: out.shipment, note: out.reason, sent_at: out.sent_at });
  if (state !== 'sent') await actions.raise({ ...what, code: state, detail: out.reason || 'Der Versand ist nicht sicher durchgegangen: bitte in BH Versand prüfen.', url: out.shipment ? `/dispatch/s/${out.shipment}` : what.url }, user);
  return state;
}

/** What was mailed and no longer holds: changed or removed positions, another total or account. */
async function compare(today, groups, user) {
  for (const old of notices.outdated(today)) await actions.raise({ ...old, code: 'changed', detail: old.text, url: `/properties/agreements/${old.number}` }, user);
  for (const group of groups) {
    const text = notices.mismatch(group);
    if (text) await actions.raise({ ...whatOf(group), code: 'mismatch', detail: text }, user);
  }
}

/** → { skipped } or { results: { key: outcome } } */
async function tick() {
  const s = settings.get();
  if (!s.enabled || !s.enabled_by) return { skipped: 'off' };
  if (!inWindow()) return { skipped: 'window' };
  const { day } = clock.berlin();
  if (!settings.claimDay(day)) return { skipped: 'done_today' };
  return run(day);
}

async function run(today) {
  const s = settings.get(); const user = { email: s.enabled_by }; const results = {};
  const groups = steps.upcoming(today);
  await compare(today, groups, user);
  await remind(today, groups, s.lead_days, user);
  for (const group of groups.filter((g) => isDue(g, today, s.lead_days))) {
    // switched off while the run is under way: stop
    if (!settings.get().enabled) break;
    try { results[group.key] = await handle(group, today, user); } catch (e) { console.error(`[properties] Staffel ${group.key}: ${e.message}`); results[group.key] = 'error'; }
    // the last day before the start and nothing went out: tell a person, unless the tenancy is given notice
    const over = group.agreement.terminated_on && group.agreement.terminated_on < group.date;
    if (group.date === addDays(today, 1) && !over && !['done', 'sent'].includes(results[group.key]) && !notices.mailed(group)) {
      await actions.raise({ ...whatOf(group), code: 'last_day', detail: 'Die neue Miete gilt ab morgen, die Erinnerung ist nicht raus: bitte den Mieter selbst informieren.' }, user);
    }
  }
  return { results };
}

function start() {
  const go = () => tick().catch((e) => console.error('[properties] Staffel-Erinnerung:', e.message));
  setTimeout(go, 30_000).unref();
  setInterval(go, 15 * 60_000).unref();
}

module.exports = { tick, run, start, inWindow, isDue };
