'use strict';
/**
 * Payment QR code after EPC069-12 version 002. The same payload as apps/finance/lib/epc.js (test/letter.test.js holds the format);
 * each app is built on its own, so finance's file cannot be required from here.
 */
const { cleanIban, ibanValid, cleanBic, bicValid } = require('./format');

const MAX_BYTES = 331;
const cut = (s, n) => [...String(s || '').replace(/[\r\n]+/g, ' ').trim()].slice(0, n).join('');

/** { payee, iban, bic, amount_cents, reference } → the text inside the code, or null */
function payload(p) {
  if (!cut(p.payee, 70) || !ibanValid(p.iban) || !Number.isInteger(p.amount_cents) || p.amount_cents < 1 || p.amount_cents > 99_999_999_999) return null;
  const lines = ['BCD', '002', '1', 'SCT', bicValid(p.bic) ? cleanBic(p.bic) : '', cut(p.payee, 70), cleanIban(p.iban), `EUR${(p.amount_cents / 100).toFixed(2)}`, '', '', cut(p.reference, 140)];
  let text = lines.join('\n');
  while (Buffer.byteLength(text) > MAX_BYTES) { lines[10] = [...lines[10]].slice(0, -1).join(''); text = lines.join('\n'); }
  return text;
}

module.exports = { payload };
