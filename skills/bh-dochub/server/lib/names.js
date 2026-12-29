'use strict';
/** File names, references and dates. */
const clean = (s, max = 40) => String(s || '').normalize('NFC').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, max).replace(/^-+|-+$/g, '');
const berlin = (date = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(date);
const german = (date) => berlin(date).split('-').reverse().join('.');

/** JJMMTT_Art_Objekt_Person.pdf */
function fileName({ kind, object, person }, date = new Date()) {
  const parts = [berlin(date).slice(2).replace(/-/g, ''), clean(kind) || 'Dokument', clean(object), clean(person)];
  return `${parts.filter(Boolean).join('_')}.pdf`;
}

/** The name a file is compared by: without ".pdf" and without what signing adds. */
function baseName(name) {
  return String(name || '').normalize('NFC').trim().replace(/\.pdf$/i, '').replace(/([ _-]*(\(signed\)|signed|finalized))+$/i, '').trim();
}
const sameName = (a, b) => baseName(a).toLowerCase() === baseName(b).toLowerCase();
const signedName = (name) => `${baseName(name)}_Signed.pdf`;

/** Lower case words, umlauts written out, "Straße", "Strasse" and "Str." alike. */
function words(text) {
  return String(text || '').normalize('NFC').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w.replace(/strasse$/, 'str'));
}

function ref(value, kind) {
  if (!value) return '';
  const shape = { case: [/^v[- ]?(\d{6})$/i, 'V'], tenancy: [/^ra[- ]?(\d{4,})$/i, 'RA-'], unit: [/^u[- ]?(\d{4,})$/i, 'U-'] }[kind];
  const m = String(value).trim().match(shape[0]);
  if (!m) throw new Error(`${kind}: ${shape[1]}${kind === 'case' ? '000001' : '0001'} erwartet`);
  return `${shape[1]}${m[1]}`;
}

module.exports = { clean, berlin, german, fileName, baseName, sameName, signedName, words, ref };
