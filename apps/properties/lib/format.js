'use strict';
/** Amounts, dates and IBAN as people read them. */
const euro = (cents) => (Number.isInteger(cents) ? `${(cents / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : '');
const date = (iso) => (/^\d{4}-\d{2}-\d{2}/.test(iso || '') ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');

const cleanIban = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();
/** ISO 13616 checksum: move the first four characters to the end, letters become numbers, mod 97 must be 1. */
function ibanValid(v) {
  const s = cleanIban(v);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s) || (s.startsWith('DE') && s.length !== 22)) return false;
  let rest = 0;
  for (const c of s.slice(4) + s.slice(0, 4)) for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}
const ibanGroups = (v) => cleanIban(v).replace(/(.{4})(?=.)/g, '$1 ');
const ibanShort = (v) => { const s = cleanIban(v); return `${s.slice(0, 4)} … ${s.slice(-4)}`; };

const cleanBic = (v) => String(v || '').replace(/\s+/g, '').toUpperCase();
/** ISO 9362: bank, country, location and optionally a branch. */
const bicValid = (v) => /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(cleanBic(v));

module.exports = { cleanBic, bicValid, euro, date, cleanIban, ibanValid, ibanGroups, ibanShort };
