'use strict';
/**
 * Encryption of the stored secrets: AES-256-GCM, random IV, AAD = entry id + owner + field, so a blob cannot be moved
 * to another entry, person or field. The key comes only from BH_KEYS_KEY (64 hex characters); without it nothing is
 * stored or shown. Each blob carries the id of its key ("<key_id>:<data>"), which is what a later rotation needs.
 * Errors never contain plain text or key material.
 */
const crypto = require('crypto');

const fail = (code, message, status) => Object.assign(new Error(message), { code, status, known: true });
const HEX_KEY = /^[0-9a-f]{64}$/i;

function keyFrom(name) {
  const v = String(process.env[name] || '').trim();
  return HEX_KEY.test(v) ? Buffer.from(v, 'hex') : null;
}

const ready = () => !!keyFrom('BH_KEYS_KEY');
const keyId = (key) => crypto.createHash('sha256').update(key).digest('hex').slice(0, 8);

function requireKey() {
  const key = keyFrom('BH_KEYS_KEY');
  if (!key) throw fail('no_key', 'Es ist kein Schlüssel eingerichtet. Passwörter können weder gespeichert noch angezeigt werden.', 503);
  return key;
}

/** iv[12] | tag[16] | ciphertext */
function gcmSeal(key, plain, aad) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url');
}

const aadOf = ({ id, owner }, field) => JSON.stringify(['bh-keys-v1', id, owner, field]);

/** entry = { id, owner } */
function encrypt(entry, field, plain) {
  const key = requireKey();
  return `${keyId(key)}:${gcmSeal(key, plain, aadOf(entry, field))}`;
}

function decrypt(entry, field, stored) {
  const key = requireKey();
  const [id, data] = String(stored).split(':');
  if (id !== keyId(key)) throw fail('key_mismatch', 'Dieser Eintrag wurde mit einem anderen Schlüssel gespeichert.', 409);
  try {
    const raw = Buffer.from(data, 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12), { authTagLength: 16 });
    d.setAAD(Buffer.from(aadOf(entry, field)));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch { throw fail('decrypt_failed', 'Der gespeicherte Wert lässt sich nicht entschlüsseln.', 409); }
}

/** Keyed fingerprint, to recognise a rejected user name or password without keeping it readable. */
const fingerprint = (kind, plain) => crypto.createHmac('sha256', requireKey()).update(JSON.stringify([kind, plain]), 'utf8').digest('hex');

module.exports = { ready, keyFrom, encrypt, decrypt, fingerprint, gcmSeal, fail };
