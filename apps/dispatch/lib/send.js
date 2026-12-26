'use strict';
/**
 * Sending: the most important file. Only the browser routes of a signed-in admin reach start() (routes/shipments.js).
 *  1. One run at a time in this process, so two runs never plan the same balance twice. Archiving comes after and holds nothing up.
 *  2. Preflight for ALL chosen shipments (version, "Geprüft", files, address, price, balance): any problem, nothing is sent.
 *     The quick checks answer at once; address, price and balance go on in the background after a few seconds (GET /run).
 *  3. The deliveries themselves, exactly once: lib/deliver.js.
 */
const crypto = require('crypto');
const { getDb, tx, nowIso, addEvent } = require('./db');
const { fail } = require('./errors');
const rules = require('./rules');
const files = require('./files');
const postage = require('./postage');
const shipments = require('./shipments');
const { plan, preview } = require('./preview');
const { execute } = require('./deliver');
const runs = require('./runs');

let current = null; // the running send, a promise
let archiving = Promise.resolve();

/** A run cut off by a restart: what was "läuft" may have gone out. */
function recover() {
  const cut = getDb().prepare("SELECT id, shipment_id, actor FROM deliveries WHERE state = 'läuft'").all();
  for (const d of cut) {
    getDb().prepare("UPDATE deliveries SET state = 'unklar', error = 'Neustart während des Versands', updated_at = ? WHERE id = ? AND state = 'läuft'").run(nowIso(), d.id);
    addEvent(d.shipment_id, d.actor, 'Neustart während des Versands: Ausgang unklar');
  }
  return cut.length;
}

/** Planned rows of the chosen channels are replaced; what another run did not send stays planned. */
function planDeliveries(user, entries, channels, balance = null) {
  return tx(() => entries.flatMap(({ all, pending }) => {
    const db = getDb(); const { s } = all;
    for (const c of channels) db.prepare("DELETE FROM deliveries WHERE shipment_id = ? AND channel = ? AND state = 'geplant'").run(s.id, c);
    return pending.map(({ channel, recipient: r, price }) => {
      const at = nowIso(); const address = channel === 'email' ? r.email : [r.street, `${r.zip} ${r.city}`, rules.isGermany(r.country) ? '' : r.country].filter(Boolean).join(', ');
      const id = Number(db.prepare(`INSERT INTO deliveries (shipment_id, recipient_id, channel, registered, state, token, to_name, to_address, price_cents, balance_before, actor, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'geplant', ?, ?, ?, ?, ?, ?, ?, ?)`).run(s.id, channel === 'email' ? r.id : null, channel, channel === 'post' ? s.registered : 'none', `bhv${crypto.randomBytes(5).toString('hex')}`, r.name, address, price ?? null, channel === 'post' ? balance : null, user.email, at, at).lastInsertRowid);
      return { id, channel, number: s.number, version: s.version };
    });
  }));
}

/** Address (again when anything changed) and fresh price of one letter. */
async function prepareLetter(email, all, pending) {
  const letter = pending.find((p) => p.channel === 'post'); if (!letter) return '';
  const [main] = all.attachments;
  let check = all.s.check_json ? JSON.parse(all.s.check_json) : null;
  if (!check || !check.ok || check.key !== postage.checkKey(main, all.recipients, all.s.registered)) {
    try { check = await postage.checkAddress(email, main, all.recipients, all.s); } catch (e) { return `Die Anschrift ließ sich nicht prüfen, Brief gesperrt: ${e.message}`.slice(0, 300); }
    shipments.update('shipments', all.s.id, { check_json: JSON.stringify(check) });
  }
  if (!check.ok) return `${check.problem}. Im Fenster gelesen: „${check.read || 'nichts'}“`;
  return '';
}

/** Everything that needs no provider: version, "Geprüft", ways, files. Throws at once. */
function pick(items, channels) {
  const entries = []; const problems = [];
  for (const item of items) {
    const all = shipments.load(item.number); const { s } = all;
    const say = (text) => problems.push({ number: s.number, text });
    if (item.version !== s.version) throw fail(`${s.number} wurde inzwischen geändert, bitte neu laden`, 409, { code: 'version' });
    if (s.discarded_at) { say('ist verworfen'); continue; }
    if (rules.expired(s)) { say(rules.expired(s)); continue; }
    if (!s.reviewed_at) { say('ist nicht als „Geprüft“ markiert'); continue; }
    const blocked = rules.blockers(s, all.recipients, all.attachments);
    if (blocked.length) { say(blocked.join(' · ')); continue; }
    const pending = plan(all, channels);
    if (!pending.length) { say(all.deliveries.some((d) => d.state === 'unklar') ? 'erst den unklaren Versand klären' : 'hier ist nichts mehr zu senden'); continue; }
    try { all.attachments.forEach(files.read); } catch (e) { say(e.message); continue; }
    entries.push({ all, pending });
  }
  refuse(problems);
  return entries;
}
function refuse(problems) {
  if (problems.length) throw fail(problems.map((p) => `${p.number}: ${p.text}`).join(' · '), 409, { code: 'blocked', problems });
}

/** Address, price and balance; → the planned deliveries. */
async function check(user, entries, channels) {
  const problems = [];
  for (const { all, pending } of entries) {
    const text = await prepareLetter(user.email, all, pending);
    if (text) problems.push({ number: all.s.number, text });
  }
  refuse(problems);
  const balance = await checkCredit(user, entries, channels);
  return planDeliveries(user, entries, channels, balance);
}

/** Every letter of the run against the balance, asked right now. Not enough or unknown: no letter and nothing else goes out. */
async function checkCredit(user, entries, channels) {
  const letters = entries.flatMap(({ all, pending }) => pending.filter((p) => p.channel === 'post').map((p) => ({ all, p })));
  if (!letters.length) return;
  const keep = () => planDeliveries(user, entries.map((e) => ({ all: e.all, pending: e.pending.filter((p) => p.channel === 'post') })), ['post']);
  let total = 0; let balance;
  try {
    for (const { all, p } of letters) {
      const [main] = all.attachments;
      p.price = await postage.price(user.email, { pages: main.pages, registered: all.s.registered, color: !!all.s.color, duplex: !!all.s.duplex, international: !rules.isGermany(p.recipient.country) }, { fresh: true });
      total += p.price;
    }
    balance = await postage.balance(user.email);
  } catch (e) {
    keep();
    throw fail(`Porto oder Guthaben nicht abrufbar, Briefe gesperrt: ${e.message}`.slice(0, 300), 409, { code: 'credit_unknown', channels });
  }
  if (total > balance) {
    keep();
    throw fail('Das Guthaben reicht nicht für alle Briefe. Es wurde nichts gesendet.', 409, { code: 'credit', total_cents: total, balance_cents: balance, missing_cents: total - balance });
  }
  return balance;
}

const archiveLater = (user, numbers) => { archiving = archiving.then(async () => { for (const n of numbers) await require('./archive').after(n, user); }).catch((e) => console.error('[dispatch] Archiv:', e)); };

/** input: { items: [{ number, version }], channels?: ['email', 'post'] } → { started, checking, run, emails, letters }; the work goes on in the background. */
async function start(user, input) {
  const items = Array.isArray(input?.items) ? input.items : [];
  const channels = Array.isArray(input?.channels) ? input.channels.filter((c) => c === 'email' || c === 'post') : ['email', 'post'];
  if (!items.length || items.length > 100 || !channels.length) throw fail('Nichts ausgewählt');
  if (new Set(items.map((i) => String(i.number).toUpperCase())).size !== items.length) throw fail('Eine Sendung ist doppelt ausgewählt');
  if (current) throw fail('Es läuft schon ein Versand, bitte kurz warten', 409, { code: 'busy' });
  const entries = pick(items, channels); // no await before "current" is taken
  let done; current = new Promise((resolve) => { done = resolve; });
  const release = () => { current = null; done(); };
  const count = (channel) => entries.reduce((n, e) => n + e.pending.filter((p) => p.channel === channel).length, 0);
  const counts = { emails: count('email'), letters: count('post') };
  const run = runs.open({ phase: 'checking', ...counts });
  const checked = check(user, entries, channels);
  checked.then(async (jobs) => {
    run.set({ phase: 'sending', ...counts });
    const skipped = await execute(user, jobs);
    run.set({ phase: 'done', ...counts, skipped });
    release();
    archiveLater(user, entries.map((e) => e.all.s.number));
  }).catch((e) => { if (!e.status) console.error('[dispatch] Versand:', e); run.set(runs.failure(e, 'Der Versand ist abgebrochen')); release(); });
  const checking = await runs.slow(checked); // a failed check is thrown here when it is quick
  return { started: true, checking, run: run.id, ...counts };
}

const settled = async () => { await current; await archiving; };
const busy = () => !!current;
/** Resolves when the deliveries of the run under way are over; archiving may still go on. */
const delivered = () => current;

module.exports = { planDeliveries, start, preview, recover, settled, busy, delivered };
