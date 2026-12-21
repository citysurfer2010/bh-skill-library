'use strict';
/**
 * Payment QR code after EPC069-12 version 002 ("GiroCode"): banking apps read payee, IBAN, amount and purpose.
 * UTF-8, unstructured remittance only, at most 331 bytes. A code is only made when payee, IBAN and amount are valid.
 */
const iban = require('./iban');

const MAX_BYTES = 331;
const cut = (s, n) => [...String(s || '').replace(/[\r\n]+/g, ' ').trim()].slice(0, n).join('');

/** → the reasons why no code can be made, empty when everything is there. */
function missing(p) {
  const out = [];
  if (!cut(p.payee, 70)) out.push('Empfänger');
  if (!iban.valid(p.iban)) out.push('gültige IBAN');
  if (!Number.isInteger(p.amount_cents) || p.amount_cents < 1 || p.amount_cents > 99_999_999_999) out.push('Betrag');
  return out;
}

const remittance = (p) => cut([p.reference, p.invoice_no && !String(p.reference || '').includes(p.invoice_no) ? `Rechnung ${p.invoice_no}` : ''].filter(Boolean).join(' '), 140);

/** → the text inside the QR code, or null. */
function payload(p) {
  if (missing(p).length) return null;
  const bic = iban.validBic(p.bic) ? iban.clean(p.bic) : '';
  const lines = ['BCD', '002', '1', 'SCT', bic, cut(p.payee, 70), iban.clean(p.iban), `EUR${(p.amount_cents / 100).toFixed(2)}`, '', '', remittance(p)];
  let text = lines.join('\n');
  while (Buffer.byteLength(text) > MAX_BYTES) { lines[10] = [...lines[10]].slice(0, -1).join(''); text = lines.join('\n'); }
  return text;
}

module.exports = { payload, missing, remittance, MAX_BYTES };
