'use strict';
/**
 * Opens the sealed login order of BH Keys: base64url(iv[12] | tag[16] | ciphertext), AES-256-GCM with the shared key
 * BH_KEYS_BROWSER_KEY and AAD "bh-browser-login-v1". Valid for 60 seconds, once, and only for the user it names.
 */
const fs = require('fs');
const crypto = require('crypto');

const AAD = Buffer.from('bh-browser-login-v1');
const TTL_MS = 60_000;
const SKEW_MS = 5_000;
const STRINGS = ['id', 'user', 'origin', 'url', 'username', 'password', 'nonce'];

/** 64 hex characters or 32 bytes in base64/base64url; anything else counts as "no key". */
function parseKey(text) {
  const t = String(text || '').trim();
  if (/^[0-9a-f]{64}$/i.test(t)) return Buffer.from(t, 'hex');
  const b = /^[A-Za-z0-9+/_-]{43}=?$/.test(t) ? Buffer.from(t, 'base64') : null;
  return b?.length === 32 ? b : null;
}
function loadKey(env = process.env) {
  if (env.BH_KEYS_BROWSER_KEY) return parseKey(env.BH_KEYS_BROWSER_KEY);
  try { return parseKey(fs.readFileSync(env.LOGIN_KEY_FILE || '/run/bh-browser/login-key', 'utf8')); } catch { return null; }
}

/** Version 2 is a bank entry: a service that does not know the strict session refuses it instead of ignoring it. */
const known = (o) => (o?.v === 1 && o.kind === undefined) || (o?.v === 2 && o.kind === 'bank');

/** → { order } or { reason }. Never throws and never says anything about the content. */
function unseal(sealed, { key, user, useNonce, now = Date.now() }) {
  if (!key) return { reason: 'not_configured' };
  let order;
  try {
    const raw = Buffer.from(String(sealed || ''), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(AAD); d.setAuthTag(raw.subarray(12, 28));
    order = JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
  } catch { return { reason: 'invalid_seal' }; }
  const extra = order?.origins === undefined || (Array.isArray(order.origins) && order.origins.length <= 10 && order.origins.every((o) => typeof o === 'string' && o));
  if (!known(order) || !STRINGS.every((k) => typeof order[k] === 'string' && order[k]) || !Number.isFinite(order.iat) || !extra) return { reason: 'invalid_seal' };
  const issued = order.iat < 1e12 ? order.iat * 1000 : order.iat; // seconds or milliseconds
  if (now - issued > TTL_MS || issued - now > SKEW_MS) return { reason: 'expired' };
  if (order.user.toLowerCase() !== user) return { reason: 'wrong_user' };
  if (!useNonce(order.nonce, issued + TTL_MS + SKEW_MS)) return { reason: 'replay' };
  return { order };
}

module.exports = { unseal, parseKey, loadKey, AAD };
