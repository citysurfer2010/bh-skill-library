'use strict';
/**
 * Automatic sign-in: owner + switch are checked, the password goes sealed to browser_login, only the state (and the
 * session for the calling app) comes back. One attempt at a time per account; lib/attempts.js decides whether one may
 * be made at all. Everything stored is a fixed word; the session is passed on, never stored or logged. A bank entry
 * is signed in only after the owner released this one sign-in (lib/releases.js), on an explicit call with a purpose,
 * one at a time per person; nothing here plans a login.
 */
const portals = require('./portals');
const attempts = require('./attempts');
const vault = require('./vault');
const releases = require('./releases');
const sealing = require('./seal');
const gateway = require('./gateway');
const usage = require('./usage-log');
const approval = require('./approval');

const STATES = ['logged_in', 'blocked', 'failed', 'approval_timeout'];
// The reasons of skills/bh-browser; anything else is "other".
const REASONS = ['captcha', 'code', 'wrong_password', 'account_locked', 'unknown', 'no_form', 'origin_mismatch', 'portal_error', 'unreachable', 'insecure_form', 'not_https',
  'invalid_url', 'blocked_address', 'double_send', 'busy', 'error', 'not_configured', 'invalid_seal', 'expired', 'wrong_user', 'replay', 'approval', 'qr', 'device_choice'];
const LOCKS = {
  wrong_password: ['locked_wrong_password', 'Das Portal hat das Passwort abgelehnt. Erst nach einer Änderung oder Freigabe wird wieder angemeldet.'],
  account_locked: ['locked_account', 'Das Portal hat das Konto gesperrt. Erst nach einer Änderung oder Freigabe wird wieder angemeldet.'],
  approval_timeout: ['locked_approval', 'Zweimal nacheinander wurde in der Banking-App nicht bestätigt. Bitte zuerst bei der Bank prüfen.'],
  unclear: ['locked_unclear', 'Der letzte Versuch blieb ohne Erfolg oder ohne Antwort. Erst nach Prüfung wird wieder angemeldet.'],
};
const running = new Set();
const bankRunning = new Set(); // owners: one bank login at a time

/** The tool's text → { state, code, sent, session?, blockedHost? }. Without "sent": false the password counts as sent. */
function answerOf(text) {
  let a; try { a = JSON.parse(text); } catch { a = null; }
  if (!a || !STATES.includes(a.state)) return { state: 'failed', code: 'bad_answer', sent: true };
  const given = a.reason || a.code;
  const code = REASONS.includes(given) ? given : a.state === 'logged_in' ? 'ok' : a.state === 'approval_timeout' ? a.state : 'other';
  return { state: a.state, code, sent: a.sent !== false, session: a.session, blockedHost: a.blockedHost };
}

/** The session as the browser names it; never one that carries the password. */
function sessionOf(session, secrets) {
  if (!session || !['string', 'object'].includes(typeof session)) return undefined;
  const json = JSON.stringify(session);
  return json.length <= 4000 && !secrets.some((s) => json.includes(JSON.stringify(s).slice(1, -1))) ? session : undefined;
}

/** The browser's "the page asks to confirm in the app" → { pending, waitSeconds } | null */
function waitingOf(text) {
  let a; try { a = JSON.parse(text); } catch { return null; }
  if (a?.state !== 'awaiting_approval' || typeof a.pending !== 'string' || !a.pending) return null;
  return { pending: a.pending, waitSeconds: Math.min(Number(a.waitSeconds) || 180, 180) };
}

/**
 * caller = { email, app } → { state, session? }; throws { status, code } when no attempt is made. A bank entry may also
 * answer { state: 'awaiting_approval', attempt, waitSeconds }; status() then says how it ended.
 */
async function login(caller, id, purpose) {
  const entry = portals.row(caller.email, id);
  const line = { actor: caller.app, purpose, action: 'login' };
  const deny = (code, message, status) => { usage.add(entry, { ...line, result: 'denied', code }); return vault.fail(code, message, status); };
  const bank = portals.isBank(entry);
  const notReleased = () => deny('not_released', 'Diese Anmeldung ist nicht freigegeben. In BH Keys beim Zugang „Eine Anmeldung erlauben“ drücken.', 403);
  if (bank && !releases.until(entry.id)) throw notReleased();
  if (!bank && !entry.auto) throw deny('switch_off', 'Dieser Zugang darf nicht automatisch genutzt werden.', 403);
  let account; let key; let password; let username; let sealed; let print;
  try {
    account = portals.account(entry);
    key = JSON.stringify(account);
    password = vault.decrypt(entry, 'password', entry.secret_password);
    username = portals.usernameOf(entry);
    print = vault.fingerprint('password', password);
    sealed = sealing.seal({ id: String(entry.id), user: gateway.gatewayUser(entry.owner), origin: entry.origin, origins: portals.originsOf(entry), url: entry.url, username, password, bank });
  } catch (e) { usage.add(entry, { ...line, result: 'denied', code: e.known ? e.code : 'internal' }); throw e; }
  if (running.has(key)) throw deny('busy', 'Für diesen Zugang läuft gerade eine Anmeldung.', 409);
  if (bank && bankRunning.has(entry.owner)) throw deny('bank_busy', 'Es läuft schon eine Anmeldung bei einer Bank. Bitte warten, bis sie beendet ist.', 409);
  const lock = attempts.lockOf(account, print);
  if (lock) throw deny(...LOCKS[lock], 409);
  if (attempts.tooSoon(account)) throw deny('too_soon', 'Zwischen zwei Anmeldungen liegen mindestens 10 Minuten.', 429);
  if (bank && !releases.take(entry.id)) throw notReleased();
  running.add(key);
  if (bank) bankRunning.add(entry.owner);
  const release = () => { running.delete(key); if (bank) bankRunning.delete(entry.owner); };
  let waits = false;
  try {
    const attempt = attempts.begin(account, print);
    const logId = usage.add(entry, { ...line, result: 'open', code: 'open' });
    /** The end of an attempt, however long it took. → what the caller gets. */
    const conclude = (answer) => {
      attempts.finish(attempt, answer);
      if (answer.blockedHost) portals.setPending(entry, answer.blockedHost);
      usage.finish(logId, answer.state, answer.code);
      const session = sessionOf(answer.session, [password]);
      return session === undefined ? { state: answer.state } : { state: answer.state, session };
    };
    const lost = { state: 'failed', code: 'gateway_unavailable', sent: true };
    let text;
    try { text = await gateway.browserLogin(entry.owner, sealed, { awaitApproval: bank }); } catch { return conclude(lost); }
    const waiting = bank ? waitingOf(text) : null;
    if (!waiting) return conclude(answerOf(text));
    const ticket = approval.follow({
      owner: caller.email, app: caller.app, entryId: entry.id, waitSeconds: waiting.waitSeconds,
      ask: async () => {
        const next = await gateway.browserLoginStatus(entry.owner, waiting.pending);
        return waitingOf(next) ? null : answerOf(next);
      },
      end: (answer) => { try { return conclude(answer || lost); } finally { release(); } },
    });
    waits = true;
    return { state: 'awaiting_approval', attempt: ticket, waitSeconds: waiting.waitSeconds };
  } finally { if (!waits) release(); }
}

module.exports = { login, status: approval.status };
