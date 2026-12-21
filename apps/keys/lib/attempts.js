'use strict';
/**
 * Protects the portal account. Before the browser is asked, the attempt is written down as open; it is removed only
 * when the sign-in worked or the browser says that nothing was sent. So one sent attempt without success, a lost answer
 * or a restart in between locks this password, until it is changed or the owner allows it again.
 * account = [owner, origin, user fingerprint] (lib/portals.js), print = password fingerprint.
 */
const { getDb, tx, nowIso } = require('./db');

const GAP_MS = 10 * 60_000;
const WHERE = 'owner = ? AND origin = ? AND user_print = ?';

/** '' | 'wrong_password' | 'account_locked' | 'unclear' */
const lockOf = (account, print) => getDb().prepare(`SELECT code FROM login_locks WHERE ${WHERE} AND pw_print = ?`).get(...account, print)?.code || '';

const lastSent = (account) => getDb().prepare(`SELECT at FROM login_sent WHERE ${WHERE}`).get(...account)?.at || '';
const tooSoon = (account) => { const at = lastSent(account); return !!at && Date.now() - Date.parse(at) < GAP_MS; };

function setSent(conn, account, at) {
  if (at) conn.prepare('INSERT INTO login_sent (owner, origin, user_print, at) VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at').run(...account, at);
  else conn.prepare(`DELETE FROM login_sent WHERE ${WHERE}`).run(...account);
}

const setLock = (conn, account, print, code) => conn.prepare(
  'INSERT INTO login_locks (owner, origin, user_print, pw_print, code, at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET code = excluded.code, at = excluded.at')
  .run(...account, print, code, nowIso());

/** Before the call → what finish needs to take it back */
function begin(account, print) {
  const before = lastSent(account);
  tx((conn) => { setLock(conn, account, print, 'unclear'); setSent(conn, account, nowIso()); });
  return { account, print, before };
}

/** answer = { state, code, sent } */
function finish({ account, print, before }, answer) {
  tx((conn) => {
    if (!answer.sent) setSent(conn, account, before);
    if (answer.code === 'wrong_password' || answer.code === 'account_locked') setLock(conn, account, print, answer.code);
    else if (answer.state === 'logged_in' || !answer.sent) conn.prepare(`DELETE FROM login_locks WHERE ${WHERE} AND pw_print = ?`).run(...account, print);
  });
}

const unlock = (account, print) => getDb().prepare(`DELETE FROM login_locks WHERE ${WHERE} AND pw_print = ?`).run(...account, print);

module.exports = { lockOf, tooSoon, begin, finish, unlock, GAP_MS };
