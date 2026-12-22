'use strict';
/**
 * The only way in from outside (/api/external): the act-as secret of the platform.
 * Another app names the person (x-act-as-email, x-act-as-role); the tool gateway only knows the user name (x-act-as-user),
 * which counts when exactly one person with that name opened this app before and is an admin (lib/people.js).
 */
const fs = require('fs');
const crypto = require('crypto');
const people = require('./people');
const { fail } = require('./errors');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function secret() { try { return fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim(); } catch { return ''; } }

/** → { email, role: 'admin', via: 'api' }; throws { status } otherwise. */
function callerOf(req) {
  const given = Buffer.from(String(req.headers['x-act-as-secret'] || ''));
  if (!given.length) throw fail('App-Schlüssel fehlt', 401);
  const own = Buffer.from(secret());
  if (!(own.length >= 32 && own.length === given.length && crypto.timingSafeEqual(given, own))) throw fail('Falscher App-Schlüssel', 401);
  const user = String(req.headers['x-act-as-user'] || '').trim();
  if (user) {
    const p = people.byUser(user);
    if (!p) throw fail('Bitte einmal BH Immobilien im Browser öffnen, dann funktionieren die Werkzeuge', 403);
    if (p.role !== 'admin') throw fail('Immobilien nur für Admins', 403);
    return { email: p.email, role: 'admin', via: 'api' };
  }
  const email = String(req.headers['x-act-as-email'] || '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw fail('x-act-as-email fehlt', 400);
  if (req.headers['x-act-as-role'] !== 'admin') throw fail('Immobilien nur für Admins', 403);
  return { email, role: 'admin', via: 'api' };
}

module.exports = { callerOf, secret };
