'use strict';
/** The sealing side as BH Keys does it, for tests. */
const crypto = require('crypto');

const KEY = crypto.createHash('sha256').update('nur-fuer-tests').digest();
function seal(order, key = KEY, aad = 'bh-browser-login-v1') {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(aad));
  const data = Buffer.concat([c.update(JSON.stringify(order)), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64url');
}
const order = (over = {}) => ({ v: 1, id: 'eintrag-1', user: 'anna', iat: Math.floor(Date.now() / 1000), nonce: crypto.randomBytes(16).toString('hex'), ...over });
module.exports = { KEY, seal, order };
