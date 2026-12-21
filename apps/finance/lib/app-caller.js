'use strict';
/**
 * Another app of the platform calling on behalf of a user (21.12.2026): Zottel hands over invoices it found.
 * It proves itself with the act-as secret every app in the container shares (the same one the MCP gateway trusts),
 * names the user and their role; the finance rules (admins + access list) then apply to that user as usual.
 */
const fs = require('fs');
const crypto = require('crypto');
const { mayUse } = require('./access');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function secret() { try { return fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim(); } catch { return ''; } }

/** → { email, role } | null (no app call) ; throws { status } when the call is an app call but not allowed. */
function callerOf(req) {
  const given = String(req.headers['x-act-as-secret'] || '');
  if (!given) return null;
  const own = secret();
  const ok = own.length >= 32 && given.length === own.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(own));
  if (!ok) throw Object.assign(new Error('Falscher App-Schlüssel'), { status: 401 });
  const email = String(req.headers['x-act-as-email'] || '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw Object.assign(new Error('x-act-as-email fehlt'), { status: 400 });
  const user = { email, role: req.headers['x-act-as-role'] === 'admin' ? 'admin' : 'user' };
  if (!mayUse(user)) throw Object.assign(new Error('Kein Zugang zu den Finanzen'), { status: 403 });
  return user;
}

module.exports = { callerOf };
