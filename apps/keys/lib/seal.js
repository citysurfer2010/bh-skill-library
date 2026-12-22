'use strict';
/**
 * The sealed content for the gateway tool browser_login (skills/bh-browser opens it): only the browser worker can read
 * it, so neither the gateway, a tool log nor a model ever sees the password. Format: base64url(iv[12] | tag[16] |
 * ciphertext), AAD "bh-browser-login-v1", key BH_KEYS_BROWSER_KEY (64 hex characters). iat in seconds; valid 60 s there.
 */
const crypto = require('crypto');
const vault = require('./vault');

const AAD = 'bh-browser-login-v1';
const ready = () => !!vault.keyFrom('BH_KEYS_BROWSER_KEY');

function seal({ id, user, origin, origins = [], url, username, password, bank = false }) {
  const key = vault.keyFrom('BH_KEYS_BROWSER_KEY');
  if (!key) throw vault.fail('no_browser_key', 'Das automatische Anmelden ist noch nicht eingerichtet.', 503);
  // Version 2 = bank entry: a browser service without the strict session refuses it.
  const plain = { v: bank ? 2 : 1, ...(bank ? { kind: 'bank' } : {}), id, user, origin, origins, url, username, password, iat: Math.floor(Date.now() / 1000), nonce: crypto.randomBytes(18).toString('base64url') };
  return vault.gcmSeal(key, JSON.stringify(plain), AAD);
}

module.exports = { seal, ready, AAD };
