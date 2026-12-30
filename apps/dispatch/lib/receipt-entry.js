'use strict';
/**
 * Enters the day of receipt (lib/receipt.js) where it is still empty: in the case and in the statement of BH Immobilien.
 * A date typed by hand stays. Once entered from here, that target is never written again (the history of the shipment says so).
 * A shipment of a statement writes nowhere once that statement is cancelled, replaced or has another shipment.
 * Never throws: an app that is away changes nothing about the dispatch, the next run tries again (jobs.js → archive.js).
 */
const { getDb, addEvent } = require('./db');
const apps = require('./apps');
const { receivedOn, addDays } = require('./receipt');
const { SENT } = require('./rules');
const { berlinDay, day } = require('./format');

const WINDOW_DAYS = 14; // the background run stops asking the other apps this long after the day of receipt
const STATEMENT = /^properties:(NK-\d+)(?::L[\d.]+)?$/;
const enc = encodeURIComponent;
const done = new Set(); // nothing left to do for this shipment and target, until the next restart
const queues = new Map(); // shipment number → promise: one writer at a time per shipment (also case-link.js markSent)

function serial(number, fn) {
  const next = (queues.get(number) || Promise.resolve()).then(fn);
  const tail = next.catch(() => {}).then(() => { if (queues.get(number) === tail) queues.delete(number); });
  queues.set(number, tail);
  return next;
}

const inHistory = (s, pattern) => !!getDb().prepare('SELECT 1 FROM events WHERE shipment_id = ? AND text LIKE ?').get(s.id, pattern);
// 409 is final (replaced, cancelled, not allowed), except an old version: that one is tried again
const final = (e) => e.upstream === 409 && e.upstreamCode !== 'version';

/**
 * Only a type with "sent_on" and "received_on" means the receipt of OUR letter: elsewhere (objection, termination) "received_on"
 * is the day a letter of the tenant came in. And only the letter the type is about counts, not any other one of the case.
 */
async function intoCase({ s, received }, user) {
  const has = (type, key) => type.fields.some((f) => f.key === key);
  const types = (await apps.get('cases', '/case-types', user)).types.filter((t) => has(t, 'sent_on') && has(t, 'received_on'));
  if (!types.length) return { settled: true };
  const c = await apps.get('cases', `/cases/${enc(s.case_ref)}`, user);
  const type = types.find((t) => t.key === c.type);
  if (!type || (type.extra?.letter_kind && type.extra.letter_kind !== s.kind) || c.fields?.received_on) return { settled: true };
  if (!received) return {};
  if (c.fields?.sent_on > received) return { settled: true, tooEarly: true };
  await apps.call('cases', 'PATCH', `/cases/${enc(s.case_ref)}`, user, { version: c.version, fields: { received_on: received } });
  return { settled: true, received };
}

/** The statement also gets day and way of dispatch while they are empty. */
async function intoStatement({ ref, st, received, sent, via }, user) {
  const set = st.sent_on ? {} : { sent_on: sent, sent_via: via };
  let tooEarly = false;
  if (received && !st.received_on) {
    tooEarly = (set.sent_on || st.sent_on) > received;
    if (!tooEarly) set.received_on = received;
  }
  const settled = !!(st.received_on || set.received_on || tooEarly);
  if (!Object.keys(set).length) return { settled, tooEarly };
  await apps.call('properties', 'POST', `/statements/${enc(ref)}/delivery`, user, { version: st.version, ...set });
  return { settled, tooEarly, received: set.received_on };
}

/** A problem with the dates goes into the history of the shipment, once. */
function sayTooEarly(s, label) {
  const text = `${label}: Zugang nicht eingetragen, er läge vor „Versendet am“`;
  if (inHistory(s, text)) return;
  addEvent(s.id, 'system', text);
  console.error(`[dispatch] ${s.number}, ${text}`);
}

async function write(number, user, asked, now) {
  const s = getDb().prepare('SELECT * FROM shipments WHERE number = ?').get(number);
  const deliveries = s ? getDb().prepare('SELECT * FROM deliveries WHERE shipment_id = ?').all(s.id) : [];
  const sent = deliveries.filter((d) => SENT.has(d.state));
  if (!sent.length) return;
  const today = berlinDay(now.toISOString());
  const received = receivedOn(deliveries, today);
  // without a person asking: only once there is a day, and only for a while after it
  if (!asked && (!received || received < addDays(today, -WINDOW_DAYS))) return;
  const ref = STATEMENT.exec(s.external_key || '')?.[1];
  const targets = [s.case_ref && { label: `Vorgang ${s.case_ref}`, into: intoCase }, ref && { label: `Abrechnung ${ref}`, into: intoStatement }]
    .filter(Boolean).map((t) => ({ ...t, key: `${s.number}:${t.label}` }))
    .filter((t) => !inHistory(s, `${t.label}: Zugang am %`) && (asked || !done.has(t.key)));
  if (!targets.length) return;
  let st;
  if (ref) {
    // the statement comes first: while BH Immobilien is away, the case waits for the next run too
    try { st = await apps.get('properties', `/records/utility_statement/${enc(ref)}`, user); } catch (e) { console.error(`[dispatch] Zugang ${s.number}, Abrechnung ${ref}: ${e.message}`); return; }
    if (st.dispatch_ref !== s.number || st.cancel_reason || st.superseded) { targets.forEach((t) => done.add(t.key)); return; }
  }
  const facts = { s, ref, st, received, sent: berlinDay(sent.map((d) => d.sent_at).sort()[0]), via: sent.some((d) => d.channel === 'post') ? 'post' : 'email' };
  for (const { label, into, key } of targets) {
    try {
      const out = await into(facts, user);
      if (out.tooEarly) sayTooEarly(s, label);
      if (out.received) addEvent(s.id, 'system', `${label}: Zugang am ${day(out.received)} eingetragen`);
      if (out.settled) done.add(key);
    } catch (e) {
      if (final(e)) done.add(key);
      console.error(`[dispatch] Zugang ${s.number}, ${label}: ${e.message}`);
    }
  }
}

/** asked: a person is looking at it right now. */
const enter = (number, user, { asked = false, now = new Date() } = {}) => serial(number, () => write(number, user, asked, now))
  .catch((e) => console.error(`[dispatch] Zugang ${number}: ${e.message}`));

module.exports = { enter, serial };
