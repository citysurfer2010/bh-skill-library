'use strict';
/**
 * The case (BH Vorgänge) gets a comment and the references once. Its status is never changed on its own: the page offers
 * "Vorgang auf Versendet setzen" when the type of the case has that status.
 */
const apps = require('./apps');
const shipments = require('./shipments');
const receipt = require('./receipt-entry');
const { fail } = require('./errors');
const { SENT } = require('./rules');
const { day, berlinDay } = require('./format');
const { setTimeout: sleep } = require('timers/promises');

const enc = encodeURIComponent;

async function note(number, user) {
  const { s, attachments, deliveries } = shipments.load(number);
  // one note per state of the proof: sent, later tracking number and delivery
  if (!s.case_ref || (s.case_noted && s.case_noted === s.proof_stamp)) return;
  const sent = deliveries.filter((d) => SENT.has(d.state));
  if (!sent.length) return;
  const ways = sent.map((d) => `${d.channel === 'email' ? 'E-Mail' : 'Post'} an ${d.to_name} am ${day(d.sent_at)}${d.tracking ? `, Sendungsnummer ${d.tracking}` : ''}${d.delivered_at ? `, zugestellt am ${day(d.delivered_at)}` : ''}`).join(', ');
  const docs = [...attachments.map((a) => a.document_ref), s.proof_ref].filter(Boolean);
  for (const ref of docs) await apps.call('cases', 'POST', `/cases/${enc(s.case_ref)}/links`, user, { kind: 'document', ref, label: ref === s.proof_ref ? `Versandnachweis ${s.number}` : s.title });
  await apps.call('cases', 'POST', `/cases/${enc(s.case_ref)}/comments`, user, { text: `Versand ${s.number} „${s.title}“: ${ways}.${docs.length ? ` Im DMS: ${docs.join(', ')}.` : ''}` });
  shipments.update('shipments', s.id, { case_noted: s.proof_stamp });
}

/** → { ref, title, status_label, can_mark } for the record view, null without a case. */
async function state(number, user) {
  const { s, deliveries } = shipments.load(number);
  if (!s.case_ref) return null;
  const c = await apps.get('cases', `/cases/${enc(s.case_ref)}`, user);
  const type = (await apps.get('cases', '/case-types', user)).types.find((t) => t.key === c.type);
  const sent = deliveries.some((d) => SENT.has(d.state));
  return { ref: s.case_ref, title: c.title, status_label: c.status_label, can_mark: sent && c.status !== 'sent' && !!type?.statuses.some((x) => x.key === 'sent'), case: c, type };
}

/** The one status the type wants between two others, '' when the way is direct or longer than that. */
function between(statuses, from, to) {
  const after = (key) => statuses.find((x) => x.key === key)?.after;
  const open = (a, b) => !after(b) || after(b).includes(a);
  return open(from, to) ? '' : after(to).find((key) => open(from, key)) || '';
}

/** "Versendet" first, then the day of receipt as far as it is known; both wait for a writer already at work. */
async function markSent(number, user) {
  const own = shipments.load(number).s.number;
  await receipt.serial(own, () => toSent(own, user));
  // the page waits for this answer: a hanging app does not hold it up, the entry goes on by itself
  await Promise.race([receipt.enter(own, user, { asked: true }), sleep(4000, undefined, { ref: false })]);
}

async function toSent(number, user) {
  const found = await state(number, user);
  if (!found?.can_mark) throw fail('Der Vorgang lässt sich nicht auf „Versendet“ setzen', 409);
  const { deliveries } = shipments.load(number);
  const sent = deliveries.filter((d) => SENT.has(d.state));
  const has = (key) => found.type.fields.some((f) => f.key === key);
  const fields = {
    ...(has('send_method') ? { send_method: sent.some((d) => d.channel === 'post') ? 'Post' : 'E-Mail' } : {}),
    ...(has('sent_on') ? { sent_on: berlinDay(sent.map((d) => d.sent_at).sort()[0]) } : {}),
  };
  const change = async (version, body) => { await apps.call('cases', 'PATCH', `/cases/${enc(found.ref)}`, user, { version, ...body }); };
  let { version } = found.case;
  // "sent" may only follow "approved": a person released the letter before it went out, so the case catches up on that step first
  const step = between(found.type.statuses, found.case.status, 'sent');
  if (step) { await change(version, { status: step }); ({ version } = await apps.get('cases', `/cases/${enc(found.ref)}`, user)); }
  await change(version, { status: 'sent', ...(Object.keys(fields).length ? { fields } : {}) });
}

module.exports = { note, state, markSent };
