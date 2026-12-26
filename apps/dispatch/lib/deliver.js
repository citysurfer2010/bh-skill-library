'use strict';
/**
 * The deliveries of a checked run (lib/send.js), one after the other:
 *  - per delivery "geplant" → "läuft" by one conditional UPDATE before the call; the database allows one live delivery per way.
 *  - a call that may have had an effect and gave no clear answer ends as "unklar" and is never repeated on its own.
 */
const { getDb, tx, nowIso, addEvent } = require('./db');
const rules = require('./rules');
const files = require('./files');
const gateway = require('./gateway');
const markup = require('./mail-markup');
const shipments = require('./shipments');

/** "geplant" → "läuft", only for exactly the confirmed version. → the row or null */
function claim(job) {
  return tx(() => {
    const all = shipments.load(job.number); const { s } = all;
    if (s.version !== job.version || !s.reviewed_at || s.discarded_at) { addEvent(s.id, 'system', 'Während des Versands geändert, nicht gesendet'); return null; }
    if (rules.expired(s)) { addEvent(s.id, 'system', `Nicht gesendet: ${rules.expired(s)}`); return null; }
    const at = nowIso();
    const got = getDb().prepare("UPDATE deliveries SET state = 'läuft', subject = ?, body = ?, started_at = ?, updated_at = ? WHERE id = ? AND state = 'geplant'").run(rules.caseSubject(s.subject, s.case_ref), s.body, at, at, job.id);
    return Number(got.changes) === 1 ? { d: { ...getDb().prepare('SELECT * FROM deliveries WHERE id = ?').get(job.id) }, all } : null;
  });
}

/** The unique mark of a delivery sits in the file name: it is what "Beim Anbieter nachsehen" searches for. */
const marked = (name, token) => `${name.replace(/\.pdf$/i, '')} (${token}).pdf`;

function message({ d, all }) {
  if (d.channel === 'email') {
    const attachments = all.attachments.map((a) => ({ filename: marked(a.name, d.token), mimeType: 'application/pdf', content: files.read(a).toString('base64') }));
    // no signature of our own: google_gmail_send appends the account's signature itself
    const text = all.s.body_format === 'markup' ? { body: markup.toHtml(d.body), html: true } : { body: d.body };
    return ['google_gmail_send', { to: d.to_address, subject: d.subject, ...text, attachments }];
  }
  const [main] = all.attachments;
  return ['letterxpress_send_letter', { pdfBase64: files.read(main).toString('base64'), filename: marked(main.name, d.token), color: !!all.s.color, duplex: !!all.s.duplex,
    international: !rules.isGermany(all.recipients.find(rules.hasAddress)?.country), registered: d.registered, notice: `BH Versand ${all.s.number} ${d.token}` }];
}

/** → what to store after a successful answer; throws (→ unklar) when the answer is not understood. */
function receipt(channel, text, d) {
  if (channel === 'email') {
    const id = /ID: ([\w-]+)/.exec(text)?.[1];
    if (!id) throw new Error('Antwort von Gmail nicht verstanden');
    return { state: 'gesendet', error: '', external_id: id, price_cents: 0 };
  }
  const out = JSON.parse(text);
  if (!out.id) throw new Error('Antwort von LetterXpress ohne Auftragsnummer');
  const letter = out.letters?.[0] || {};
  return { ...rules.providerState(out.status), external_id: String(out.id), tracking: letter.tracking || '', price_cents: typeof letter.price === 'number' && letter.price > 0 ? Math.round(letter.price * 100) : d.price_cents };
}

function finish(id, set) {
  const row = { ...set, updated_at: nowIso() };
  getDb().prepare(`UPDATE deliveries SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND state = 'läuft'`).run(...Object.values(row), id);
}

async function deliver(user, job) {
  const claimed = claim(job); if (!claimed) return job.number;
  const { d, all } = claimed; const what = d.channel === 'email' ? `E-Mail an ${d.to_address}` : `Brief an ${d.to_name}`;
  let call;
  try { call = message(claimed); } catch (e) { finish(d.id, { state: 'fehlgeschlagen', error: e.message.slice(0, 500) }); addEvent(all.s.id, user.email, `${what} nicht gesendet: ${e.message}`); return; }
  try {
    const got = receipt(d.channel, await gateway.callTool(user.email, ...call), d);
    finish(d.id, { sent_at: nowIso(), ...got });
    addEvent(all.s.id, user.email, got.state === 'gesendet' ? `${what} gesendet` : `${what}: ${got.error}`);
  } catch (e) {
    const state = gateway.certainlyNotSent(e) ? 'fehlgeschlagen' : 'unklar';
    finish(d.id, { state, error: String(e.message).slice(0, 500) });
    addEvent(all.s.id, user.email, state === 'unklar' ? `${what}: Ausgang unklar` : `${what}: fehlgeschlagen (${e.message})`);
    console.error(`[dispatch] ${all.s.number} ${d.channel}: ${e.message}`);
  }
}

async function execute(user, jobs) {
  // e-mails first: they are quick, a slow letter does not hold them up
  const skipped = new Set(); // changed while the run was under way: not sent, the page names them
  for (const job of [...jobs].sort((a, b) => a.channel.localeCompare(b.channel))) { const number = await deliver(user, job); if (number) skipped.add(number); }
  return [...skipped];
}

module.exports = { execute };
