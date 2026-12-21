'use strict';
/** IBAN and BIC: normalize, check the ISO 13616 check digits, show in groups of four. */
const clean = (s) => String(s || '').replace(/[\s-]+/g, '').toUpperCase();

function valid(value) {
  const iban = clean(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

const format = (value) => clean(value).replace(/(.{4})/g, '$1 ').trim();
const validBic = (value) => /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(clean(value));

module.exports = { clean, valid, format, validBic };
