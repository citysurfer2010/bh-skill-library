'use strict';
/** "Nächste Staffeln" with their state, and the preview of one mail with real data. Reads only, apart from a state BH Versand reports. */
const apps = require('./apps');
const clock = require('./clock');
const settings = require('./rent-settings');
const steps = require('./rent-steps');
const notices = require('./rent-notices');
const actions = require('./rent-actions');
const attempts = require('./rent-attempts');
const confirmations = require('./rent-confirm');
const { factsOf } = require('./rent-facts');
const { tenantsOn } = require('./computed');
const { tx } = require('./db');
const { addDays } = require('./dates');
const { date } = require('./format');
const markup = require('./mail-markup');
const { fail } = require('./errors');

const SENT = ['Versendet', 'Zugestellt'];

/** The next stage of every tenancy. */
function next(today) {
  const seen = new Set();
  return steps.upcoming(today).filter((g) => !seen.has(g.agreement.id) && seen.add(g.agreement.id));
}

/** A person may have cleared an unsent or unclear shipment in BH Versand. */
async function refresh(group, row, user) {
  if (!row?.shipment || row.state === 'sent') return row;
  try {
    const s = await apps.get('dispatch', `/shipments/${row.shipment}`, user);
    if (SENT.includes(s.status)) notices.record(group, { state: 'sent', sent_at: (s.deliveries || []).map((d) => d.sent_at).filter(Boolean).sort().pop() });
  } catch { return row; }
  return notices.stateOf(group);
}

const addressed = (notice) => notice.recipients.map((r) => `${r.name} <${r.email}>`);
/** The fingerprint together with the text it stands for: the page shows exactly this before it confirms. Tools get neither text. */
const unread = (facts, user) => ({ confirm: facts.fingerprint,
  mail: user.via === 'api' ? null : { to: addressed(facts.notice), subject: facts.notice.subject, html: markup.toHtml(facts.notice.body) } });

/** `confirm` is the fingerprint of what a person still has to look at, `to` who would get it. */
async function entry(group, today, s, user) {
  const row = await refresh(group, notices.stateOf(group), user);
  const planned = [addDays(group.date, -s.lead_days), today].sort()[1];
  // today's run is over or the window is closed: the next one is tomorrow
  const day = planned === today && (s.last_run_on === today || clock.berlin().hour >= 18) ? addDays(today, 1) : planned;
  const money = steps.amounts(group.agreement.id, group.date);
  const out = { key: group.key, agreement: group.agreement.number, tenants: tenantsOn(group.agreement.id, today), date: group.date, old_total_cents: money.old_total_cents, total_cents: money.total_cents,
    shipment: row?.shipment || '', case_ref: actions.caseOf(group.agreement.id, group.date), state: 'planned', label: '', hint: '', to: [], confirm: null, mail: null };
  const changed = notices.changedSince(group);
  if (row?.state === 'sent' && !changed) {
    const differs = notices.mismatch(group);
    return { ...out, state: differs ? 'hint' : 'sent', label: `Verschickt am ${date(row.sent_at.slice(0, 10))}`, hint: differs };
  }
  if (changed || group.block) return { ...out, state: 'hint', label: 'Hinweis', hint: changed || group.block };
  if (row && ['unclear', 'discarded'].includes(row.state)) {
    const text = { unclear: 'Versand unklar: in BH Versand prüfen', discarded: 'Sendung in BH Versand verworfen: keine automatische E-Mail' }[row.state];
    return { ...out, state: 'hint', label: text, hint: row.note };
  }
  const facts = await factsOf(group, today, user);
  if (facts.code !== 'contacts') attempts.readable(group.agreement.id, group.date);
  const tried = attempts.attemptOf(group.agreement.id, group.date);
  const failedTry = () => ({ ...out, state: 'hint', label: `Noch nicht verschickt: Versuch am ${date(tried.last_day)} ohne Erfolg`, hint: tried.note });
  if (facts.code && facts.code !== 'confirm') return tried ? failedTry() : { ...out, state: 'hint', label: 'Hinweis', hint: facts.problem };
  out.to = facts.notice.recipients.map((r) => r.email);
  if (day >= group.date) return { ...out, state: 'hint', label: 'Hinweis', hint: 'Für den automatischen Versand ist es zu spät: bitte den Mieter selbst informieren.' };
  const when = `${date(day)}${s.enabled ? '' : ' (Schalter ist aus)'}`;
  if (facts.code === 'confirm') return { ...out, label: `Wartet auf Bestätigung, geplant am ${when}`, hint: facts.notice.hint, ...unread(facts, user) };
  if (tried) return failedTry();
  if (row?.state === 'failed') return { ...out, state: 'hint', label: 'Nicht verschickt, neuer Versuch am nächsten Lauf', hint: row.note };
  return { ...out, label: `Bestätigt, geplant am ${when}`, hint: facts.notice.hint };
}

/** What the next run would mail with this lead time, if switched on → { when, items } */
async function nextRun(today, leadDays, s, user) {
  const { hour } = clock.berlin();
  const late = hour >= 18 || s.last_run_on === today;
  const day = late ? addDays(today, 1) : today;
  const items = [];
  for (const group of steps.upcoming(day)) {
    if (addDays(group.date, -leadDays) > day || group.block || notices.changedSince(group) || ['sent', 'unclear', 'discarded'].includes(notices.stateOf(group)?.state)) continue;
    const facts = await factsOf(group, today, user);
    if (!facts.code) items.push(`${group.agreement.number} ab ${date(group.date)}`);
  }
  return { when: late ? 'morgen' : hour < 9 ? 'heute ab 9 Uhr' : 'heute', items };
}

/** query.lead_days: the lead time to count "what goes out on switching on" with (default: the stored one). */
async function list(user, query = {}) {
  const { day } = clock.berlin(); const s = settings.get();
  const lead = Number(query.lead_days ?? s.lead_days);
  const items = [];
  for (const group of next(day)) items.push(await entry(group, day, s, user));
  const gone = notices.outdated(day).map((o) => ({ agreement: o.number, date: o.date, text: o.text }));
  const nextSend = await nextRun(day, Number.isInteger(lead) && lead >= 1 && lead <= 180 ? lead : s.lead_days, s, user);
  return { enabled: s.enabled, lead_days: s.lead_days, items, changed: gone, next_run: nextSend };
}

/** query.key (RA-0001:2027-01-01), else the next stage that can be mailed. */
async function preview(query, user) {
  const { day } = clock.berlin();
  const group = query?.key ? steps.find(query.key) : next(day).find((g) => !g.block);
  if (query?.key && (!group || group.date <= day)) throw fail('Diese Stufe gibt es nicht (mehr)', 404);
  if (!group) return { key: null, problem: next(day)[0]?.block || 'Zurzeit steht keine Staffel an.' };
  const facts = await factsOf(group, day, user);
  const head = { key: group.key, agreement: group.agreement.number, date: group.date };
  if (!facts.notice) return { ...head, problem: facts.problem };
  const n = facts.notice;
  const done = notices.mailed(group);
  // „Stimmt so“ belongs to the text of this very answer
  const open = facts.code === 'confirm' && group.date > day && !group.block && !notices.changedSince(group) && !['sent', 'unclear', 'discarded'].includes(notices.stateOf(group)?.state);
  return { ...head, problem: group.block || (done ? '' : facts.problem) || '', confirm: open ? facts.fingerprint : null, subject: n.subject, to: addressed(n), body: n.body, html: markup.toHtml(n.body), hint: n.hint };
}

/** „Stimmt so“ and „Alle geprüft“: items [{ key, fingerprint }] as the person saw them; all or none, else 409. */
async function confirm(input, user) {
  const { day } = clock.berlin();
  const items = Array.isArray(input?.items) ? input.items : [];
  if (!items.length || items.length > 200) throw fail('Nichts ausgewählt');
  const stale = () => fail('Die Angaben haben sich inzwischen geändert: bitte neu laden und noch einmal ansehen.', 409);
  const seen = [];
  for (const item of items) {
    const group = steps.find(item?.key);
    if (!group || group.date <= day || group.block || notices.changedSince(group)) throw stale();
    const facts = await factsOf(group, day, user);
    if (!facts.fingerprint || facts.fingerprint !== item.fingerprint) throw stale();
    seen.push([group, facts.fingerprint]);
  }
  tx(() => { for (const [group, fingerprint] of seen) confirmations.store(group, fingerprint, user.email); });
  return { confirmed: seen.length };
}

module.exports = { list, preview, confirm };
