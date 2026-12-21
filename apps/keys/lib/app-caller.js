'use strict';
/**
 * Another app of the platform calling on behalf of a user. It proves itself with the act-as secret every app in the
 * container shares, and names the user. The role is ignored on purpose: here an admin has no extra rights.
 */
const fs = require('fs');
const crypto = require('crypto');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fail = (message, status) => Object.assign(new Error(message), { status });

function secret() { try { return fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim(); } catch { return ''; } }

/** → { email, app }; throws { status } when the secret is missing or wrong, or no user is named. */
function callerOf(req) {
  const given = String(req.headers['x-act-as-secret'] || '');
  if (!given) throw fail('App-Schlüssel fehlt', 401);
  const a = Buffer.from(given); const b = Buffer.from(secret()); // lengths in bytes: timingSafeEqual throws on unequal buffers
  if (!(b.length >= 32 && a.length === b.length && crypto.timingSafeEqual(a, b))) throw fail('Falscher App-Schlüssel', 401);
  const email = String(req.headers['x-act-as-email'] || '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw fail('x-act-as-email fehlt', 400);
  const app = String(req.headers['x-app-name'] || '');
  return { email, app: /^[a-z0-9-]{1,30}$/.test(app) ? app : 'app' };
}

module.exports = { callerOf, secret };
