'use strict';
/**
 * Calls between the apps of the platform (21.12.2026). Incoming: another app (DMS, finance, Zottel) acting for a user proves
 * itself with the act-as secret all apps in the container share; the contacts rules then apply to that user (admins only).
 * Outgoing: the contacts app asks finance for its counterparties the same way.
 */
const fs = require('fs');
const crypto = require('crypto');

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function secret() { try { return fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim(); } catch { return ''; } }

/** → { email, role } | null (no app call); throws { status } when the call is an app call but not allowed. */
function callerOf(req) {
  const given = String(req.headers['x-act-as-secret'] || '');
  if (!given) return null;
  const own = secret();
  const ok = own.length >= 32 && given.length === own.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(own));
  if (!ok) throw Object.assign(new Error('Falscher App-Schlüssel'), { status: 401 });
  const email = String(req.headers['x-act-as-email'] || '').trim().toLowerCase();
  if (!EMAIL.test(email)) throw Object.assign(new Error('x-act-as-email fehlt'), { status: 400 });
  if (req.headers['x-act-as-role'] !== 'admin') throw Object.assign(new Error('Kontakte nur für Admins'), { status: 403 });
  return { email, role: 'admin' };
}

/** GET another app for a user; → JSON, throws with .status. */
async function call(url, email, role) {
  const s = secret(); if (!s) throw Object.assign(new Error('App-Schlüssel fehlt'), { status: 500 });
  const r = await fetch(url, { headers: { 'x-act-as-secret': s, 'x-act-as-email': email, 'x-act-as-role': role } });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(data?.error || `HTTP ${r.status}`), { status: r.status });
  return data;
}

module.exports = { callerOf, call };
