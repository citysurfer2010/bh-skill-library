'use strict';
/**
 * Automatic sign-in: owner + switch are checked, the password goes sealed to browser_login, only the state (and the
 * session for the calling app) comes back. One attempt at a time per account; lib/attempts.js decides whether one may
 * be made at all. Everything stored is a fixed word; the session is passed on, never stored or logged.
 */
const portals = require('./portals');
const attempts = require('./attempts');
const vault = require('./vault');
const sealing = require('./seal');
const gateway = require('./gateway');
const usage = require('./usage-log');

const STATES = ['logged_in', 'blocked', 'failed'];
// The reasons of skills/bh-browser; anything else is "other".
const REASONS = ['captcha', 'code', 'wrong_password', 'account_locked', 'unknown', 'no_form', 'origin_mismatch', 'portal_error', 'unreachable', 'insecure_form', 'not_https',
  'invalid_url', 'blocked_address', 'double_send', 'busy', 'error', 'not_configured', 'invalid_seal', 'expired', 'wrong_user', 'replay'];
const LOCKS = {
  wrong_password: ['locked_wrong_password', 'Das Portal hat das Passwort abgelehnt. Erst nach einer Änderung oder Freigabe wird wieder angemeldet.'],
  account_locked: ['locked_account', 'Das Portal hat das Konto gesperrt. Erst nach einer Änderung oder Freigabe wird wieder angemeldet.'],
  unclear: ['locked_unclear', 'Der letzte Versuch blieb ohne Erfolg oder ohne Antwort. Erst nach Prüfung wird wieder angemeldet.'],
};
const running = new Set();

/** The tool's text → { state, code, sent, session?, blockedHost? }. Without "sent": false the password counts as sent. */
function answerOf(text) {
  let a; try { a = JSON.parse(text); } catch { a = null; }
  if (!a || !STATES.includes(a.state)) return { state: 'failed', code: 'bad_answer', sent: true };
  const given = a.reason || a.code;
  const code = REASONS.includes(given) ? given : a.state === 'logged_in' ? 'ok' : 'other';
  return { state: a.state, code, sent: a.sent !== false, session: a.session, blockedHost: a.blockedHost };
}

/** The session as the browser names it; never one that carries the password. */
function sessionOf(session, secrets) {
  if (!session || !['string', 'object'].includes(typeof session)) return undefined;
  const json = JSON.stringify(session);
  return json.length <= 4000 && !secrets.some((s) => json.includes(JSON.stringify(s).slice(1, -1))) ? session : undefined;
}

/** caller = { email, app } → { state, session? }; throws { status, code } when no attempt is made. */
async function login(caller, id, purpose) {
  const entry = portals.row(caller.email, id);
  const line = { actor: caller.app, purpose, action: 'login' };
  const deny = (code, message, status) => { usage.add(entry, { ...line, result: 'denied', code }); return vault.fail(code, message, status); };
  if (!entry.auto) throw deny('switch_off', 'Dieser Zugang darf nicht automatisch genutzt werden.', 403);
  let account; let key; let password; let username; let sealed; let print;
  try {
    account = portals.account(entry);
    key = JSON.stringify(account);
    password = vault.decrypt(entry, 'password', entry.secret_password);
    username = portals.usernameOf(entry);
    print = vault.fingerprint('password', password);
    sealed = sealing.seal({ id: String(entry.id), user: gateway.gatewayUser(entry.owner), origin: entry.origin, origins: portals.originsOf(entry), url: entry.url, username, password });
  } catch (e) { usage.add(entry, { ...line, result: 'denied', code: e.known ? e.code : 'internal' }); throw e; }
  if (running.has(key)) throw deny('busy', 'Für diesen Zugang läuft gerade eine Anmeldung.', 409);
  const lock = attempts.lockOf(account, print);
  if (lock) throw deny(...LOCKS[lock], 409);
  if (attempts.tooSoon(account)) throw deny('too_soon', 'Zwischen zwei Anmeldungen liegen mindestens 10 Minuten.', 429);
  running.add(key);
  try {
    const attempt = attempts.begin(account, print);
    const logId = usage.add(entry, { ...line, result: 'open', code: 'open' });
    let answer;
    try { answer = answerOf(await gateway.browserLogin(entry.owner, sealed)); } catch { answer = { state: 'failed', code: 'gateway_unavailable', sent: true }; }
    attempts.finish(attempt, answer);
    if (answer.blockedHost) portals.setPending(entry, answer.blockedHost);
    usage.finish(logId, answer.state, answer.code);
    const session = sessionOf(answer.session, [password]);
    return session === undefined ? { state: answer.state } : { state: answer.state, session };
  } finally { running.delete(key); }
}

module.exports = { login };
