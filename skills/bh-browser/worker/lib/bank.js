'use strict';
/**
 * The read-only rules of a "bank (view only)" session. Much stricter than the normal portal session: when in doubt,
 * locked. Pressing needs a whole label of a short list; addresses, bodies and everything else that names a control must be free
 * of acting words. An umlaut and its spelling ("ae") are the same, invisible characters do not count.
 */
const SESSION_MS = 10 * 60_000;
const lifetimeMs = (env = process.env) => Math.min(Number(env.BANK_SESSION_MS) || SESSION_MS, SESSION_MS);

// Anywhere inside a word (German compounds: "dauerauftragaendern").
const STEMS = /ueberweis|transfer|aender|bearbeit|loesch|anleg|angelegt|neuanlage|neuerauftrag|neuerdauer|einricht|erfass|aussetz|ausgesetzt|pausier|kuendig|freigabe|freigeb|einstellung|passwort|kennwort|kontaktdaten|anschrift|delete|update|create|remove|cancel|suspend|resume|approv|authori[sz]|confirm|bestaetig|settings|password|payment|execut|ausfuehr|submit|hinzufueg|beantrag|bestell|sperr|widerruf|unterschr|signier|aktivier|speicher|kopier|duplizier|eroeffn|wecker|modify|revoke|activat|entfern|stornier|beend|stopp|verlaenger|verschieb|unterbrech|erteil|beauftrag|umbuch|uebertrag|rueckgabe|zurueckgeb|zurueckbuch|zurueckruf|aufloes|schliess|einwillig|terminate|disable|enable|save|insert|accept|reject|close|mutation/;
// Only as a whole word ("tan" is also part of "instant").
const WORDS = new Set(['neu', 'neue', 'neuer', 'neuen', 'neues', 'new', 'add', 'edit', 'change', 'stop', 'pause', 'send', 'senden', 'sign', 'pay', 'bezahlen', 'tan', 'itan', 'mtan', 'pushtan', 'chiptan', 'phototan', 'kontakt', 'kontakte', 'contact', 'contacts', 'adresse', 'address', 'profil', 'profile', 'block', 'unblock', 'move', 'copy', 'set']);
// "?limit=50" is how lists are read, so this word counts in paths and labels only.
const LIMIT = new Set(['limit', 'limits']);
// Names under which a call says only which stored operation to run, not what it does.
const OPAQUE = /^((query|operation|document|doc|persisted[_-]?query)[_-]?(id|name|hash)|persistedquery|sha256hash|hash|op[_-]?code)$/i;

// Keys of a body that name a payment (also inside a word: "zielIban"). A list is filtered by time and page, not by these.
const ORDER_KEY = /betrag|amount|empfaenger|recipient|payee|verwendungszweck|purpose|iban/;
/** Invisible characters are dropped, "TANStart" and "btnDelete" become words. */
const plain = (s) => String(s || '').normalize('NFC').replace(/[\p{Cf}\u034f]/gu, '')
  .replace(/([a-zäöüß])([A-ZÄÖÜ])/g, '$1 $2').replace(/([A-ZÄÖÜ]{2,})([A-ZÄÖÜ][a-zäöü])/g, '$1 $2')
  .toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss');
const tokens = (s) => plain(s).split(/[^a-z0-9]+/).filter(Boolean);
const lockedWords = (s, extra) => tokens(s).some((t) => WORDS.has(t) || STEMS.test(t) || !!extra?.has(t));

const orderKey = (k) => ORDER_KEY.test(plain(k).replace(/[^a-z0-9]/g, ''));
const lockedKey = (k) => OPAQUE.test(k) || lockedWords(k) || orderKey(k);
function decoded(s) { try { return decodeURIComponent(s); } catch { return null; } }
/** An address that could lead to acting. The host is not looked at. */
function lockedAddress(url) {
  let u; try { u = new URL(url); } catch { return true; }
  const path = decoded(u.pathname); const rest = decoded(`${u.search}${u.hash}`.replace(/\+/g, ' '));
  return path === null || rest === null || /graphql/i.test(path) || [...u.searchParams.keys()].some((k) => OPAQUE.test(k)) || lockedWords(path, LIMIT) || lockedWords(rest);
}

// The last part of the path has to name reading.
const READ_CALL = new Set(['list', 'liste', 'search', 'suche', 'query', 'abfrage', 'abfragen', 'read', 'get', 'fetch', 'load', 'laden', 'overview', 'uebersicht', 'details', 'detail', 'view', 'anzeigen', 'find']);
const SIGN_OUT = new Set(['logoff', 'logout', 'abmelden', 'signout', 'ausloggen']);
// The same words anywhere in an address ("log-out", "geraeteAbmelden").
const SIGNS_OUT = /(log|sign)[^a-z0-9]?(out|off)|abmeld|auslogg/;
// The only path parts that may stand before the word that signs out.
const NEUTRAL = new Set(['auth', 'api', 'session', 'banking', 'login']);
// Only while the service signs out: ending the session or its token.
const SESSION_WORDS = new Set(['session', 'sessions', 'token', 'oauth', 'auth']);
const END_PARTS = new Set(['session', 'sessions', 'token', 'revoke', 'end', 'invalidate', 'destroy']);
// Files a page is built from; chunks are often named after what they are for ("transfer.js").
const CODE_FILES = new Set(['script', 'stylesheet', 'font']);
const pathParts = (url) => new URL(url).pathname.replace(/\/+$/, '').split('/');
const lastPart = (url) => tokens(pathParts(url).pop());

/** Does the address (path or query) say anything about signing out? Unreadable counts as yes. */
function saysSignOut(url) {
  const u = new URL(url); const text = decoded(`${u.pathname}${u.search}${u.hash}`);
  return text === null || SIGNS_OUT.test(plain(text));
}

/** Is this a call that only ends the session? */
function signOutCall(url) {
  const before = pathParts(url); const last = tokens(before.pop());
  if (lockedWords(decoded(before.join('/')) ?? 'delete') || lockedWords(decoded(new URL(url).search) ?? 'delete')) return false;
  const ahead = tokens(before.join('/'));
  if (last.length > 0 && last.every((t) => SIGN_OUT.has(t))) return ahead.every((t) => NEUTRAL.has(t));
  // "session/revoke": before it also the words for a session itself.
  return last.length > 0 && last.every((t) => END_PARTS.has(t)) && ahead.every((t) => NEUTRAL.has(t) || SESSION_WORDS.has(t))
    && [...ahead, ...last].some((t) => SESSION_WORDS.has(t));
}

/** Every key and value of a parsed body, also JSON or percent-encoding nested in a value. */
function harmless(value, depth = 0) {
  if (depth > 8) return false;
  if (typeof value === 'string') {
    const text = decoded(value) ?? value;
    if (lockedWords(text)) return false;
    if (!/^\s*[[{]/.test(text)) return true;
    try { return harmless(JSON.parse(text), depth + 1); } catch { return false; }
  }
  if (!value || typeof value !== 'object') return true;
  return Object.entries(value).every(([k, v]) => (Array.isArray(value) || !lockedKey(k)) && harmless(v, depth + 1));
}

/** A body has to be JSON or a form in UTF-8, so that what it says can be read. */
function readableBody(req) {
  const bytes = req.postDataBuffer();
  if (!bytes?.length) return true;
  const [mime, ...params] = String(req.headers()['content-type'] || '').toLowerCase().split(';').map((s) => s.trim());
  if (params.some((p) => p.startsWith('charset=') && !/^charset="?utf-?8"?$/.test(p))) return false;
  const text = bytes.toString('utf8');
  // The raw text too: of a key that is written twice, parsing keeps only one.
  if (lockedWords(decoded(text.replace(/\+/g, ' ')) ?? text)) return false;
  if (mime === 'application/x-www-form-urlencoded') return [...new URLSearchParams(text)].every(([k, v]) => !lockedKey(k) && harmless(v));
  if (mime !== 'application/json' && !mime.endsWith('+json')) return false;
  // Every key as written: of one that stands twice, parsing keeps only the last value.
  for (const [, key] of text.matchAll(/"((?:[^"\\]|\\.)*)"\s*:/g)) { try { if (orderKey(JSON.parse(`"${key}"`))) return false; } catch { return false; } }
  try { return harmless(JSON.parse(text)); } catch { return false; }
}

/**
 * May the signed-in bank page send this? GET: portal only and no locked word. POST: single page apps read with it, so
 * a script call (never a form) to an address whose last part names reading, with no locked word in address or body.
 * Every other method is refused. Signing out, in any method, only while the service itself signs out, and then only a
 * call that does nothing but end the session.
 */
function mayRequest(req, allows, { signingOut = false } = {}) {
  const method = req.method(); const url = req.url(); const type = req.resourceType();
  if (method === 'GET' && CODE_FILES.has(type)) return true;
  if (method === 'GET' && (type === 'image' || type === 'media') && !allows(url)) return true;
  if (!allows(url) || Object.keys(req.headers()).some((h) => /method-override|^x-http-method$/i.test(h))) return false;
  if (signingOut && ['GET', 'POST', 'DELETE'].includes(method) && signOutCall(url)) return true;
  if (!['GET', 'HEAD', 'POST', 'OPTIONS'].includes(method) || lockedAddress(url) || saysSignOut(url)) return false;
  if (method !== 'POST') return true;
  if ((type !== 'fetch' && type !== 'xhr') || !lastPart(url).some((t) => READ_CALL.has(t))) return false;
  // What says to whom and how much belongs to an order, never to reading a list.
  if ([...new URL(url).searchParams.keys()].some(orderKey)) return false;
  return readableBody(req);
}

// What a button or link must say as a whole to be pressed (after plain()): these labels, page numbers, arrows, or an
// account row made of the kind of account, the IBAN and the balance.
const LABELS = /^(dauerauftraege|umsaetze|finanzstatus|uebersicht|details|mehr anzeigen|zurueck|schliessen|\d{1,4}|[«»‹›<>]{1,2})$/;
const ACCOUNT_ROW = /^((giro|girokonto|konto|tagesgeld|tagesgeldkonto|sparkonto|gemeinschaftskonto|privatkonto|geschaeftskonto|verrechnungskonto|kontokorrent) )?(iban:? ?)?[a-z]{2}\d{2}( ?\d){10,30}( [-+]?\d{1,3}(\.\d{3})*,\d{2} ?(€|eur))?$/;
const label = (s) => plain(s).replace(/\s+/g, ' ').trim();

/** Where a link leads: a web address or a script without acting words; anything else stays locked. */
function mayFollow(href) {
  if (/^javascript:/i.test(href)) { const script = decoded(href.slice(11)); return script !== null && !lockedWords(script) && !SIGNS_OUT.test(plain(script)); }
  return /^https?:/i.test(href) && !lockedAddress(href) && !saysSignOut(href);
}

/** d = describe() of page-model.js */
function mayPress(d) {
  if (['input', 'select', 'textarea', 'label', 'option', 'form'].includes(d.tag) || d.inForm) return false;
  if (['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio', 'textbox', 'combobox', 'option'].includes(d.role)) return false;
  // "Schließen" alone closes a dialog; next to anything else it closes an account.
  if ([d.text, d.value, d.title, d.ariaLabel, d.name, d.id, d.extra].some((v) => label(v) !== 'schliessen' && lockedWords(v, LIMIT))) return false;
  if (d.href && !mayFollow(d.href)) return false;
  const said = label(d.text || d.ariaLabel || d.title);
  return LABELS.test(said) || ACCOUNT_ROW.test(said);
}

module.exports = { lifetimeMs, lockedAddress, mayRequest, mayPress };
