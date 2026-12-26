'use strict';
/** After an unclear outcome: look at the provider first, then confirm or send again. And cancel a letter within 15 minutes. */
const { getDb, nowIso, addEvent } = require('./db');
const { fail } = require('./errors');
const gateway = require('./gateway');
const shipments = require('./shipments');

const { CANCEL_MS, RETRY_MS } = require('./rules');
const { dayTime } = require('./format');

function find(number, id) {
  const all = shipments.load(number);
  const d = all.deliveries.find((x) => x.id === Number(id));
  if (!d) throw fail('Versand nicht gefunden', 404);
  return { all, d };
}
const touch = (id, set, where = '') => {
  const row = { ...set, updated_at: nowIso() };
  return Number(getDb().prepare(`UPDATE deliveries SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ?${where}`).run(...Object.values(row), id).changes);
};

/** The marks in the attachment names of a found e-mail: the last block, a mail text can quote such a heading. */
async function marks(email, messageId) {
  const blocks = (await gateway.callTool(email, 'google_gmail_get', { messageId })).split('\nAnhänge (');
  return (blocks.length > 1 ? blocks.at(-1) : '').match(/bhv[0-9a-f]{10}/g) || [];
}

/** Failed or freed tries of this shipment by the same way to the same recipient: one of them may have arrived after all. */
const earlierTries = (d) => getDb().prepare("SELECT * FROM deliveries WHERE shipment_id = ? AND channel = ? AND lower(to_address) = lower(?) AND id < ? AND state = 'fehlgeschlagen' ORDER BY id")
  .all(d.shipment_id, d.channel, d.to_address, d.id);

/**
 * By the marks in the file name, and by recipient and subject since the first try: Gmail's file name search alone can lag.
 * Only a mark of this shipment proves it. A mail with another mark, or one already recorded for another delivery, is someone
 * else's; one without any mark is only "similar".
 */
async function searchMail(email, d, earlier) {
  const tries = [d, ...earlier];
  const since = Math.floor(Math.min(...tries.map((t) => Date.parse(t.started_at || t.created_at))) / 1000) - 300;
  const seen = new Set(getDb().prepare("SELECT external_id FROM deliveries WHERE channel = 'email' AND id != ? AND state IN ('gesendet', 'zugestellt')").all(d.id).map((r) => r.external_id));
  const subjects = [...new Set(tries.map((t) => t.subject.replace(/"/g, ' ')).filter(Boolean))];
  const queries = [...tries.map((t) => `in:sent filename:${t.token}`), ...subjects.map((s) => `in:sent to:${d.to_address.split(',')[0]} subject:("${s}") after:${since}`)];
  let similar = ''; let before = '';
  for (const query of queries) {
    const out = await gateway.callTool(email, 'google_gmail_search', { query, maxResults: 5 });
    if (/^Keine Nachrichten/.test(out)) continue;
    const ids = [...out.matchAll(/^ID: ([\w-]+)/gm)].map((m) => m[1]);
    if (!ids.length) throw fail('Antwort von Gmail nicht verstanden', 502);
    for (const id of ids.filter((x) => !seen.has(x))) {
      seen.add(id);
      const found = await marks(email, id);
      if (found.includes(d.token)) return { result: 'found', id };
      if (earlier.some((t) => found.includes(t.token))) before ||= id;
      if (!found.length) similar ||= id;
    }
  }
  if (before) return { result: 'earlier', id: before };
  return similar ? { result: 'similar', id: similar } : { result: 'missing', id: '' };
}

/** The provider's own record of this delivery → { result: found | earlier | similar | missing, id } */
async function search(email, d) {
  const earlier = earlierTries(d);
  if (d.channel === 'email') return searchMail(email, d, earlier);
  let before = '';
  for (const filter of [undefined, 'queue', 'hold', 'done']) {
    const jobs = JSON.parse(await gateway.callTool(email, 'letterxpress_jobs', filter ? { filter } : {})).filter((j) => j.status !== 'canceled');
    const by = (t) => jobs.find((j) => `${j.notice || ''} ${j.filename || ''}`.includes(t.token));
    const own = by(d);
    if (own) return { result: 'found', id: String(own.id) };
    const old = earlier.map(by).find(Boolean);
    if (old) before ||= String(old.id);
  }
  return before ? { result: 'earlier', id: before } : { result: 'missing', id: '' };
}

const SAID = { found: 'Beim Anbieter gefunden', earlier: 'Ein früherer Versuch ist doch angekommen', similar: 'Beim Anbieter nur eine ähnliche E-Mail ohne Kennung gefunden', missing: 'Beim Anbieter nicht gefunden' };
async function lookup(number, id, user) {
  const { all, d } = find(number, id);
  if (d.state !== 'unklar') throw fail('Hier gibt es nichts nachzusehen', 409);
  let hit;
  try { hit = await search(user.email, d); } catch (e) { throw fail(`Beim Anbieter nachsehen ging nicht: ${e.message}`.slice(0, 300), 502); }
  touch(d.id, { looked_at: nowIso(), lookup: hit.result, external_id: hit.id }, " AND state = 'unklar'");
  addEvent(all.s.id, user.email, SAID[hit.result]);
  return hit.result;
}

/** "Als gesendet bestätigen": the person has looked and says it went out. */
function confirm(number, id, user, body) {
  const { all, d } = find(number, id);
  if (d.state !== 'unklar') throw fail('Nur ein unklarer Versand lässt sich bestätigen', 409);
  if (!d.looked_at) throw fail('Bitte zuerst beim Anbieter nachsehen', 409);
  if (d.lookup === 'similar' && body?.similar !== true) throw fail('Gefunden wurde nur eine ähnliche E-Mail ohne Kennung: bitte ausdrücklich wählen', 409);
  touch(d.id, { state: 'gesendet', sent_at: d.created_at, error: '' }, " AND state = 'unklar'");
  addEvent(all.s.id, user.email, d.lookup === 'similar' ? 'Ähnliche E-Mail als gesendet gewertet' : 'Als gesendet bestätigt');
  require('./archive').after(all.s.number, user).catch(() => {});
}

/** "Erneut senden": only frees the way, no sooner than 10 minutes after the attempt and after a search made right now. */
async function release(number, id, user) {
  const { all, d } = find(number, id);
  if (d.state !== 'unklar') throw fail('Nur ein unklarer Versand lässt sich freigeben', 409);
  if (!d.looked_at) throw fail('Bitte zuerst beim Anbieter nachsehen', 409);
  if (d.lookup === 'earlier') throw fail('Ein früherer Versuch ist doch angekommen: bitte als gesendet bestätigen, nicht erneut senden', 409);
  if (d.lookup === 'found') throw fail('Beim Anbieter gefunden: bitte als gesendet bestätigen, nicht erneut senden', 409);
  const earliest = Date.parse(d.started_at || d.created_at) + RETRY_MS;
  if (Date.now() < earliest) throw fail(`Erneut senden geht frühestens 10 Minuten nach dem Versuch (ab ${dayTime(new Date(earliest).toISOString())})`, 409);
  const now = await lookup(number, id, user);
  if (now === 'earlier') throw fail('Ein früherer Versuch ist doch angekommen: bitte als gesendet bestätigen, nicht erneut senden', 409);
  if (now === 'found') throw fail('Inzwischen beim Anbieter gefunden: bitte als gesendet bestätigen', 409);
  if (now === 'similar' && d.lookup !== 'similar') throw fail('Inzwischen gibt es eine ähnliche E-Mail ohne Kennung: bitte erst im Postfach ansehen', 409);
  touch(d.id, { state: 'fehlgeschlagen', error: 'Beim Anbieter nicht gefunden, zum erneuten Senden freigegeben' }, " AND state = 'unklar'");
  addEvent(all.s.id, user.email, 'Zum erneuten Senden freigegeben');
}

async function cancel(number, id, user) {
  const { all, d } = find(number, id);
  if (d.channel !== 'post' || !['gesendet', 'angehalten'].includes(d.state)) throw fail('Nur ein gesendeter oder angehaltener Brief lässt sich stornieren', 409);
  // a held letter has not left: it can be cancelled as long as the provider takes it
  if (d.state === 'gesendet' && Date.now() - Date.parse(d.sent_at) > CANCEL_MS) throw fail('Die 15 Minuten sind vorbei', 409);
  try { await gateway.callTool(user.email, 'letterxpress_cancel_job', { id: Number(d.external_id) }); } catch (e) { throw fail(`Stornieren hat nicht geklappt, der Brief geht vermutlich raus: ${e.message}`.slice(0, 300), 502); }
  touch(d.id, { state: 'storniert' }, " AND state IN ('gesendet', 'angehalten')");
  // the person decides anew whether it goes out again
  shipments.update('shipments', all.s.id, { reviewed_by: null, reviewed_at: null, version: all.s.version + 1, updated_at: nowIso() });
  addEvent(all.s.id, user.email, 'Brief storniert');
  require('./archive').after(all.s.number, user).catch(() => {});
}

module.exports = { lookup, confirm, release, cancel };
