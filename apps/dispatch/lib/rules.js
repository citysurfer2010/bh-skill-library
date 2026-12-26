'use strict';
/** Pure rules: which ways are preselected, who gets what, and the status of a shipment (computed, never stored). */
const { berlinDay, euro } = require('./format');
const { fail } = require('./errors');

const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/;
const hasAddress = (r) => !!(r.street && r.zip && r.city);
const placeKey = (r) => [r.street, r.zip, r.city, r.country].join('|').toLowerCase().replace(/\s+/g, ' ');

// words that only introduce a case number and go with it
const LEAD = String.raw`(?:(?<![\p{L}\d])(?:zu|siehe|vgl\.|s\.|Vorgang)\s*)*`;
/** The number with the words before it, in brackets of its own or anywhere else in the text. */
function withoutRef(text, ref) {
  const bare = String.raw`(?<![\w-])${ref}(?![\w-])`;
  if (!new RegExp(bare, 'i').test(text)) return text;
  return text.replace(new RegExp(String.raw`\(\s*${LEAD}${bare}\s*\)`, 'giu'), '')
    .replace(new RegExp(String.raw`[,;]\s*${LEAD}${bare}(?=\s*\))`, 'giu'), '')
    .replace(new RegExp(String.raw`(?<=\(\s*${LEAD})${bare}\s*[,;:]\s*`, 'giu'), '')
    .replace(new RegExp(String.raw`${LEAD}${bare}(?:\s*:)?`, 'giu'), '')
    .replace(/\s+/g, ' ').replace(/ ([:;,)])/g, '$1').replace(/^[\s:;,|–-]+|[\s:;,|–-]+$/g, '');
}

/**
 * The case number always stands at the end of the subject, „… [V000123]“, never twice. `previous` is the case it replaces.
 * The one place for this rule: used when saving and again before sending.
 */
function caseSubject(subject, caseRef, previous = '') {
  let out = String(subject || '');
  const refs = [previous, caseRef].filter(Boolean);
  for (const ref of refs) out = out.replace(new RegExp(`\\s*\\[${ref}\\]`, 'gi'), '');
  for (const ref of refs) out = withoutRef(out, ref);
  out = out.trim();
  if (!caseRef) return out;
  const suffix = ` [${caseRef}]`;
  return `${out.slice(0, 200 - suffix.length).trim()}${suffix}`;
}

/** → { email_on, post_on, registered, reason } for recipients and amount. */
function defaults(recipients, amountCents, settings) {
  const email = recipients.some((r) => r.email);
  const high = Number.isInteger(amountCents) && amountCents > settings.threshold_cents;
  const missing = recipients.some((r) => !r.email);
  const post = high || (missing && recipients.length > 0);
  let reason = '';
  if (high) reason = `Nachzahlung über ${euro(settings.threshold_cents)}: zusätzlich Post mit Einschreiben als Zugangsnachweis vorausgewählt.`;
  else if (post) reason = 'Ohne E-Mail-Adresse: Post vorausgewählt.';
  // The amount rule always asks for proof of receipt, also when the default for ordinary letters is "none".
  const registered = !post ? 'none' : high && settings.registered === 'none' ? 'einwurf' : settings.registered;
  return { email_on: email, post_on: post, registered, reason };
}

/** Why this shipment cannot go out as selected; [] when it can. */
function blockers(s, recipients, attachments) {
  const out = [];
  if (!recipients.length) out.push('Kein Empfänger');
  if (!attachments.length) out.push('Kein PDF');
  if (!s.email_on && !s.post_on) out.push('Kein Versandweg gewählt');
  if (s.email_on && recipients.some((r) => r.email) && !String(s.body || '').trim()) out.push('Der E-Mail-Text ist leer');
  if (s.post_on) {
    if (!recipients.some(hasAddress)) out.push('Für die Post fehlt die Anschrift');
    if (new Set(recipients.filter(hasAddress).map(placeKey)).size > 1) out.push('Verschiedene Anschriften: je Anschrift eine eigene Sendung anlegen (das PDF hat nur ein Adressfeld)');
    if (attachments.length > 1) out.push('Per Post geht nur ein PDF: Anlagen in das Hauptdokument einfügen');
    if (s.registered !== 'none' && recipients.some((r) => hasAddress(r) && !isGermany(r.country))) out.push('Einschreiben geht nur innerhalb Deutschlands');
  }
  const addressed = recipients.find(hasAddress);
  for (const r of recipients) {
    const byMail = s.email_on && r.email;
    const byPost = s.post_on && addressed && (!hasAddress(r) ? false : placeKey(r) === placeKey(addressed));
    if (!byMail && !byPost) out.push(`${r.name} bekommt so nichts: E-Mail-Adresse oder Anschrift fehlt bzw. Weg ist abgewählt`);
  }
  return out;
}

const isGermany = (c) => ['', 'deutschland', 'de', 'germany'].includes(String(c || '').trim().toLowerCase());

/** Shipments of the automatic rent step reminder (lib/rent-notice.js): nobody else makes them, and no tool changes them. */
const AUTO = 'auto-rent:';
const isAuto = (key) => String(key || '').startsWith(AUTO);
const keepTools = (s, user) => { if (isAuto(s.external_key) && user.via === 'api') throw fail('Die automatische Staffel-Erinnerung ändert nur eine Person in der App', 403); };

/** The deliveries a shipment should have: one e-mail per recipient with address (the reminder: one for all), one letter. */
function wanted(s, recipients) {
  const out = [];
  const mailed = s.email_on ? recipients.filter((r) => r.email) : [];
  // the rent step reminder is one e-mail to all tenants together (lib/rent-notice.js)
  if (mailed.length && isAuto(s.external_key)) out.push({ channel: 'email', recipient: { ...mailed[0], name: mailed.map((r) => r.name).join(', '), email: mailed.map((r) => r.email).join(', ') } });
  else for (const r of mailed) out.push({ channel: 'email', recipient: r });
  const addressed = recipients.find(hasAddress);
  if (s.post_on && addressed) out.push({ channel: 'post', recipient: addressed });
  return out;
}
const keyOf = (channel, recipientId) => (channel === 'post' ? 'post' : `email:${recipientId}`);

/** What LetterXpress says about a job → the state of the delivery. Only "queue" and "done" mean it goes its way. */
function providerState(status) {
  if (status === 'queue' || status === 'done') return { state: 'gesendet', error: '' };
  if (status === 'hold') return { state: 'angehalten', error: 'Angehalten beim Anbieter: der Brief geht noch nicht raus (meist fehlt Guthaben).' };
  return { state: 'angehalten', error: `Unbekannter Stand beim Anbieter: „${String(status || 'ohne Angabe').slice(0, 40)}“. Bitte beim Anbieter prüfen.` };
}
const RETRY_MS = 10 * 60_000; // an unclear attempt is sent again no sooner than this

const CANCEL_MS = 15 * 60_000; // a letter can be cancelled for 15 minutes
const SENT = new Set(['gesendet', 'zugestellt']);
const LOCKING = new Set(['läuft', 'gesendet', 'zugestellt', 'unklar', 'angehalten']);
/** Content and recipients are frozen once anything went out or may have gone out. */
const isLocked = (deliveries) => deliveries.some((d) => LOCKING.has(d.state));

/** Latest delivery per channel and recipient; cancelled ones do not count. */
function latest(deliveries) {
  const out = new Map();
  for (const d of [...deliveries].sort((a, b) => a.id - b.id)) if (d.state !== 'storniert') out.set(keyOf(d.channel, d.recipient_id), d);
  return out;
}

function status(s, recipients, attachments, deliveries) {
  if (s.discarded_at) return 'Verworfen';
  const now = latest(deliveries);
  const all = [...now.values()];
  const want = wanted(s, recipients).map((w) => keyOf(w.channel, w.recipient.id));
  // what may be out or is stuck always counts; a failed try only while its way and recipient are still wanted
  if (all.some((d) => d.state === 'unklar' || d.state === 'angehalten' || (d.state === 'fehlgeschlagen' && want.includes(keyOf(d.channel, d.recipient_id))))) return 'Fehler';
  const sent = all.filter((d) => SENT.has(d.state));
  if (!sent.length && !all.some((d) => d.state === 'läuft')) return recipients.length && attachments.length && want.length ? 'Zu prüfen' : 'Entwurf';
  if (sent.length && want.every((k) => SENT.has(now.get(k)?.state))) {
    const letters = sent.filter((d) => d.channel === 'post');
    return letters.length && letters.every((d) => d.state === 'zugestellt') ? 'Zugestellt' : 'Versendet';
  }
  return 'Teilweise versendet';
}

/** JJMMTT of today in Berlin, as our file names start. */
const fileDay = () => berlinDay(new Date().toISOString()).slice(2).replace(/-/g, '');

/** A letter whose dates hold only until a day (German time): after it, only a new release goes out. → reason | '' */
const expired = (s) => (s.valid_until && s.valid_until < berlinDay(new Date().toISOString())
  ? `war nur bis ${s.valid_until.split('-').reverse().join('.')} gültig und geht nicht mehr raus: bitte in der App, aus der das Schreiben kommt, neu freigeben` : '');

/** Set only when a shipment is made: nobody lengthens it later, a new release makes a new shipment. */
function untilOf({ valid_until: until }) {
  if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) throw fail('valid_until: Datum als JJJJ-MM-TT');
  return until || null;
}

module.exports = { untilOf, expired, AUTO, isAuto, keepTools, fileDay, providerState, RETRY_MS, CANCEL_MS, caseSubject, EMAIL, hasAddress, isGermany, defaults, blockers, wanted, keyOf, latest, isLocked, status, SENT };
