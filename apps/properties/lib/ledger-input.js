'use strict';
/** Single values of the routes of the tenant accounts, with a German message naming the field. */
const { validDay } = require('./values');
const { TEXT_MAX } = require('./model/fields');
const { fail } = require('./errors');

const given = (v) => v !== undefined && v !== null && v !== '';
function day(v, label) {
  if (!given(v)) return null;
  if (!validDay(String(v))) throw fail(`${label}: Datum als JJJJ-MM-TT`);
  return String(v);
}
function month(v, label) {
  if (!/^(19|20)\d\d-(0[1-9]|1[0-2])$/.test(String(v ?? ''))) throw fail(`${label}: Monat als JJJJ-MM`);
  return String(v);
}
/** Whole cents above zero; signed: any whole number. */
function cents(v, label, { signed = false, optional = false } = {}) {
  if (!given(v)) { if (optional) return null; throw fail(`${label}: fehlt`); }
  const n = Number(v);
  if (!Number.isSafeInteger(n) || Math.abs(n) > 1_000_000_000 || (!signed && n <= 0)) throw fail(`${label}: Betrag in ganzen Cent${signed ? '' : ', größer als 0'}`);
  return n;
}
const words = (v, max = TEXT_MAX) => (given(v) ? String(v).trim().slice(0, max) || null : null);
function doc(v) {
  if (!given(v)) return null;
  if (!/^D\d{6}$/.test(String(v))) throw fail('Beleg: Dokumentnummer wie D000001');
  return String(v);
}

module.exports = { day, month, cents, words, doc, given };
