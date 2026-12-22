'use strict';
/**
 * Everything that keeps a signed-in session harmless: the password never leaves for another host and never shows up in
 * an answer, nothing is written or sent, and buttons that change something are refused.
 */
const { Fail } = require('./errors');

const { classify } = require('./classify');
const bankRules = require('./bank');

/** Origin for comparing: with https, "www.name" and "name" are the same place; otherwise the host must be identical. */
const canon = (u) => { try { const x = new URL(u); return x.protocol === 'https:' ? `https://${x.host.replace(/^www\./, '')}` : x.origin; } catch { return ''; } };
/** → allows(url): is this one of the origins that may get the password and be the portal? */
const allower = (origins) => { const set = new Set(origins.map(canon)); return (u) => !!canon(u) && set.has(canon(u)); };
const hostOf = (u) => { try { return new URL(u).hostname; } catch { return ''; } };
/** The forms a secret can take in a URL, a header or a request body. */
const forms = (s) => [...new Set([s, encodeURIComponent(s), new URLSearchParams({ a: s }).toString().slice(2), JSON.stringify(s).slice(1, -1), Buffer.from(s).toString('base64')])];
const decodeBasic = (v) => (/^basic /i.test(v) ? Buffer.from(v.slice(6), 'base64').toString('utf8') : '');

/** A request of a window that is only just opening has no frame yet: that counts as the page itself. */
const mainFrame = (req) => { try { return !req.frame().parentFrame(); } catch { return true; } };
const STATIC = new Set(['script', 'stylesheet', 'font']);
const CALLS = new Set(['fetch', 'xhr']);
/** Same main domain (only to name a host the person may want to allow; it never allows anything). */
function sameDomain(a, b) {
  const main = (host) => {
    if (/^[\d.]+$|:/.test(host)) return host;
    const parts = host.replace(/\.$/, '').split('.');
    const deep = parts.length > 2 && parts.at(-1).length === 2 && /^(co|com|org|net|ac|gv|or)$/.test(parts.at(-2));
    return parts.slice(deep ? -3 : -2).join('.');
  };
  return !!a && !!b && main(a) === main(b);
}
const WRITES = new Set(['PUT', 'PATCH', 'DELETE']);

/**
 * Request guard of one login (phase before → login → signed). During the login only the allowed origins are reached,
 * except plain scripts, styles and fonts without the password, and the password is sent at most once. It never goes
 * anywhere else, not even later. A 307/308 would repeat the body, so it is refused.
 */
function netGuard(allows, password, portal = '', { bank = false } = {}) {
  const needles = forms(password);
  const found = (s) => needles.some((n) => s.includes(n));
  const has = (req) => found(`${req.url()}\n${req.postDataBuffer()?.toString('utf8') || ''}\n${Object.values(req.headers()).flatMap((v) => [v, decodeBasic(v)]).join('\n')}`);
  function decide(req) {
    const secret = has(req);
    // While a bank session is signed out, its own rules decide about DELETE as well.
    if (net.phase === 'signed' && WRITES.has(req.method()) && !(bank && net.signingOut)) return false;
    if (net.phase === 'signed' && bank && !bankRules.mayRequest(req, allows, net)) { refuse(req); return false; }
    if (!allows(req.url()) && (net.phase === 'login' || secret)) {
      if (!secret && req.method() === 'GET' && STATIC.has(req.resourceType())) return true;
      // A dropped call of the portal's own domain explains a login that leads nowhere.
      if (!secret && CALLS.has(req.resourceType()) && sameDomain(hostOf(req.url()), hostOf(portal))) net.siblingHost ||= hostOf(req.url());
      // Third-party beacons are simply dropped; only the password or the page itself going elsewhere is a mismatch.
      if (secret) net.flags.stopped = true;
      if (secret || (req.isNavigationRequest() && mainFrame(req))) { net.flags.foreign = true; net.blockedHost = hostOf(req.url()); }
      return false;
    }
    if (!secret) return true;
    if (found(req.url())) { net.flags.leak = true; net.flags.stopped = true; return false; }
    net.sends += 1;
    if (net.phase === 'login' && net.sends > 1) { net.flags.again = true; return false; }
    return true;
  }
  /** Which calls of the bank page were refused, so that a missing list can be explained. No query, digits and long parts hidden. */
  const refuse = (req) => {
    net.refusals += 1;
    // A long part of a path may be a token or an id: it is left out altogether.
    const path = new URL(req.url()).pathname.split('/').map((part) => (part.length > 20 ? '…' : part.replace(/\d/g, '#'))).join('/');
    const line = `${req.method()} ${path.slice(0, 80)}`;
    if (net.refused.length < 10 && !net.refused.includes(line)) net.refused.push(line);
  };
  const net = {
    refused: [], refusals: 0, signingOut: false,
    /** Is this the signed-in page of a bank? */
    strict: () => bank && net.phase === 'signed',
    /** Where a redirect of that page may lead. */
    allowRedirect: (next) => allows(next) && !bankRules.lockedAddress(next),
    phase: 'before', sends: 0, answer: undefined, flags: {}, blockedHost: '', siblingHost: '', clicked: false, posted: false,
    allow(req) {
      const ok = decide(req);
      // A POST to the portal after the click may carry the password in a form we cannot read (hashed by the page).
      if (ok && net.clicked && req.method() === 'POST' && allows(req.url())) net.posted = true;
      return ok;
    },
    /** The answer to the request that carried the password tells how the login went. */
    allowStatus(req, status) {
      if (!has(req)) return true;
      net.answer ??= status;
      if (status !== 307 && status !== 308) return true;
      net.flags.redirect = true; return false;
    },
    failed(req) { if (has(req)) net.answer ??= 0; },
  };
  return net;
}

/** Replaces every occurrence of the secrets in all strings of an answer; file contents (base64) stay as they are. */
function redact(value, secrets) {
  if (typeof value === 'string') return secrets.flatMap(forms).reduce((s, n) => s.split(n).join('•••'), value);
  if (Array.isArray(value)) return value.map((v) => redact(v, secrets));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, k === 'base64' ? v : redact(v, secrets)]));
  return value;
}

/** A picture cannot be redacted: refuse it when the page shows the password anywhere. */
async function refuseSecretScreen(h) {
  if (!h.secrets) return;
  const shown = await h.page.evaluate(() => [document.title, document.body?.innerText || '', ...[...document.querySelectorAll('input, textarea')].filter((e) => e.type !== 'password').map((e) => e.value)].join('\n'));
  if (h.secrets.some((s) => shown.includes(s))) throw new Fail('state', 'Die Seite zeigt das Passwort an, davon gibt es kein Bildschirmfoto.');
}

function refuseWrite() {
  throw new Fail('state', 'Angemeldetes Portal: hier wird nur gelesen und heruntergeladen. Ausfüllen, Hochladen und Absenden sind gesperrt.');
}

const CHANGES = /speichern|einricht|erteil|schaden|ändern|aendern|aktivieren|entfernen|stornier|widerruf|beauftrag|anfordern|hinzufüg|annehmen|ablehnen|überweis|ueberweis|einwillig|save|update|remove|cancel|(^|[^a-z])add([^a-z]|$)/i;
const changes = (d) => CHANGES.test([d.text, d.value, d.title, d.ariaLabel, d.name, d.id].filter(Boolean).join(' '));
// Paging: a number or an arrow as the whole text.
const PAGE_MARK = /^\s*(\d{1,4}|[«»‹›<>]{1,2}|weiter|zurück|nächste|vorherige)\s*$/i;
const PER_PAGE = /^\s*(\d{1,4}\s*)?(einträge\s+)?(pro|je) seite\s*$/i;
const scripted = (d) => d.tag === 'a' && (!/^https?:/.test(d.href) || d.href.endsWith('#'));
const VIEW = /öffnen|oeffnen|ansehen|herunterladen|download|(^|[^a-zäöüß])(weiter|anzeigen)([^a-zäöüß]|$)|zurück|zurueck|nächste|naechste|vorherige|(^|[^a-z])(next|previous|back)([^a-z]|$)|^\s*(seite \d+|\d{1,4}|[«»‹›<>]{1,2})\s*$/i;

// A count alone does not make a folder: not with one of these activities as a whole word in any label or name.
const ACTIVITY = /(^|[^a-zäöüß])(teilen|freigeben|hochladen|upload|senden|versenden|absenden|unterschreiben|signieren|löschen|loeschen|umbenennen|ersetzen|delete|send|sign|genehmigen|bestätigen|bestaetigen|zustimmen|ablehnen|abstimmen|bezahlen|beauftragen|kündigen|kuendigen|als gelesen markieren)([^a-zäöüß]|$)/i;
const counted = (d) => /\(\s*\d{1,5}\s*\)\s*$/.test(d.text || '') && ![d.text, d.value, d.ariaLabel, d.title, d.name, d.id].some((v) => ACTIVITY.test(String(v || '').replace(/[\s_-]+/g, ' ')));

/**
 * In a signed-in portal only links and buttons that look (open, show, download, forward, back, page, tab) may be
 * pressed, never a field or checkbox, and nothing that sends or changes.
 */
function mayPress(d) {
  // An element without any role: only what looks like a folder or something that unfolds.
  if (d.clickable) return !!d.text && (counted(d) || !!d.expandable) && !changes(d) && classify(d) !== 'submit';
  const button = d.tag === 'input' && ['button', 'submit', 'image'].includes(d.type);
  if (['select', 'textarea', 'label'].includes(d.tag) || (d.tag === 'input' && !button)) return false;
  if (classify(d) === 'submit' || changes(d)) return false;
  // Folder rows built as real buttons: "Abrechnungen (3)", outside of any form.
  if ((d.tag === 'button' || d.role === 'button') && !d.inForm && counted(d)) return true;
  // href="#" is a button in disguise. As a page number or arrow it counts only inside a page navigation.
  if (scripted(d) && PAGE_MARK.test(d.text)) return !!d.pager;
  if ((d.tag === 'a' && !scripted(d)) || d.role === 'tab' || (d.tag === 'a' && PER_PAGE.test(d.text))) return true;
  return [d.text, d.value, d.ariaLabel, d.title].some((label) => label && VIEW.test(label));
}

// A file name with an ending browser_download can deliver.
const FILE_NAME = /[^\s./\\]\.(pdf|jpe?g|png|tiff?)(?![a-z0-9])/i;
const FILE_ACTIONS = /lösch|loesch|hochladen|upload|unterschreib|signier|umbenenn|ersetzen|(^|[^a-zäöüß])(senden|versenden|absenden|teilen|freigeben|delete|send|sign)([^a-zäöüß]|$)/i;
/** The file name a button shows ("Abrechnung 2025.pdf 14.10.2026 69.0 KB"), else ''. */
const documentName = (text) => { const m = FILE_NAME.exec(text || ''); return m ? text.slice(0, m.index + m[0].length).replace(/["\\/]/g, '_').trim() : ''; };

const FILE_BUTTON = /^\s*(herunterladen|download|pdf öffnen|pdf anzeigen)\s*$/i;
/**
 * For browser_download only: also a button that is named like a document, and a form button whose whole text asks for
 * the file. Never in a form with something to fill in, never when a label or name says that it sends or changes.
 */
function mayDownload(d) {
  if (mayPress(d)) return true;
  const button = d.tag === 'button' || (d.tag === 'input' && ['submit', 'image'].includes(d.type));
  const label = { text: d.text, value: d.value, title: d.title, ariaLabel: d.ariaLabel, name: d.name, id: d.id };
  if (d.formHasFields || changes(d) || classify(label) === 'submit') return false;
  if ((button || d.role === 'button' || d.clickable) && documentName(d.text)) return !FILE_ACTIONS.test(Object.values(label).join(' '));
  return button && FILE_BUTTON.test(d.text || d.value || '');
}

module.exports = { netGuard, mayDownload, documentName, redact, refuseSecretScreen, refuseWrite, mayPress, changes, allower, canon, hostOf, forms };
