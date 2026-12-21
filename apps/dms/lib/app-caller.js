'use strict';
/**
 * Another app of the platform calling on behalf of a user (21.12.2026): Zottel hands over Gmail attachments.
 * It proves itself with the act-as secret every app in the container shares (the same check as finance and contacts),
 * names the user (and their role). Only for the routes of routes/app-documents.js; the Bearer API keys of routes/external.js stay apart.
 */
const fs = require('fs');
const crypto = require('crypto');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fail = (message, status) => Object.assign(new Error(message), { status });

function secret() { try { return fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim(); } catch { return ''; } }

/** → { email, role }; throws { status } when the secret is missing, wrong, or no user is named. */
function callerOf(req) {
  const given = String(req.headers['x-act-as-secret'] || '');
  if (!given) throw fail('App-Schlüssel fehlt', 401);
  const own = secret();
  const a = Buffer.from(given); const b = Buffer.from(own); // lengths in bytes: timingSafeEqual throws on unequal buffers
  const ok = b.length >= 32 && a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) throw fail('Falscher App-Schlüssel', 401);
  const email = String(req.headers['x-act-as-email'] || '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw fail('x-act-as-email fehlt', 400);
  return { email, role: req.headers['x-act-as-role'] === 'admin' ? 'admin' : 'user' };
}

module.exports = { callerOf };
