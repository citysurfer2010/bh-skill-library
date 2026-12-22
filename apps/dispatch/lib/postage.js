'use strict';
/** Price, balance and address check of LetterXpress through the gateway. Unknown is never guessed: the caller gets an error. */
const gateway = require('./gateway');
const { getDb } = require('./db');
const files = require('./files');
const { isGermany, hasAddress } = require('./rules');

const call = async (email, name, args) => JSON.parse(await gateway.callTool(email, name, args));
const cents = (v) => {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) throw new Error('LetterXpress nennt keinen Betrag');
  return Math.round(n * 100);
};

const RECENT_MS = 30 * 60_000;
/**
 * The balance minus our own letters the provider may not have booked yet. A held letter is taken off as long as it is held. Sent ones
 * for half an hour, from the balance before the first of them (balance_before): a reading that is already that much lower has them
 * booked; anything else still has their postage taken off, also after a top-up (rather too little than a letter the credit does not cover).
 */
function unbooked(read) {
  const held = getDb().prepare("SELECT coalesce(sum(price_cents), 0) AS n FROM deliveries WHERE channel = 'post' AND state = 'angehalten'").get().n;
  const free = read - held;
  const rows = getDb().prepare("SELECT price_cents, balance_before FROM deliveries WHERE channel = 'post' AND state IN ('läuft', 'gesendet', 'unklar') AND balance_before IS NOT NULL AND started_at > ? ORDER BY started_at, id")
    .all(new Date(Date.now() - RECENT_MS).toISOString());
  if (!rows.length) return Math.max(0, free);
  const before = rows[0].balance_before; const spent = rows.reduce((n, r) => n + (r.price_cents || 0), 0);
  return Math.max(0, free > before ? free - spent : Math.min(free, before - spent));
}
async function balance(email) { return unbooked(cents((await call(email, 'letterxpress_balance', {})).balance)); }

const cache = new Map(); // "pages|registered|color|duplex|international" → { at, cents }
/** Price of one letter in cents. fresh: asked again (right before sending), else at most 10 minutes old. */
async function price(email, { pages, registered, color = false, duplex = false, international = false }, { fresh = false } = {}) {
  const key = `${pages}|${registered}|${color}|${duplex}|${international}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 600_000) return hit.cents;
  const out = cents((await call(email, 'letterxpress_price', { pages, color, duplex, international, registered })).price);
  if (!out) throw new Error('LetterXpress nennt keinen Preis');
  cache.set(key, { at: Date.now(), cents: out });
  return out;
}

const words = (v) => String(v || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/stra(ss|ß)e\b|str\./g, 'str ').replace(/(\d+)\s+([a-z])\b/g, '$1$2').split(/[^a-z0-9]+/).filter(Boolean);
const run = (hay, needle) => needle.length > 0 && hay.some((_, i) => needle.every((w, j) => hay[i + j] === w));

/** Does the address read from the window name these recipients? → '' or what differs. */
function difference(read, recipients) {
  const seen = words(read);
  if (!seen.length) return 'LetterXpress erkennt keine Anschrift im Adressfeld';
  const addressed = recipients.find(hasAddress);
  if (!run(seen, words(addressed.street))) return 'Straße oder Hausnummer weicht ab';
  if (!seen.includes(words(addressed.zip)[0]) || !run(seen, words(addressed.city))) return 'PLZ oder Ort weicht ab';
  if (!recipients.some((r) => words(r.name).every((w) => seen.includes(w)))) return 'Der Name weicht ab';
  return '';
}

/** What the check belongs to: the file, the expected addresses and whether the code of a registered letter stands in the window. */
const checkKey = (attachment, recipients, registered = 'none') => files.sha256(Buffer.from(JSON.stringify([attachment.sha256, recipients.map((r) => [r.name, r.street, r.zip, r.city, r.country]), registered !== 'none'])));

/** Test run at LetterXpress: nothing is printed. → { key, ok, read, problem, pages } */
async function checkAddress(email, attachment, recipients, { registered = 'none', color = 0, duplex = 0 } = {}) {
  const international = recipients.some((r) => hasAddress(r) && !isGermany(r.country));
  const out = await call(email, 'letterxpress_check_letter', { pdfBase64: files.read(attachment).toString('base64'), color: !!color, duplex: !!duplex, international, registered });
  const problem = difference(out.address, recipients) || out.problem || '';
  return { key: checkKey(attachment, recipients, registered), ok: !problem, read: String(out.address || '').slice(0, 500), problem, pages: out.pages || attachment.pages };
}

module.exports = { balance, price, checkAddress, checkKey, difference };
