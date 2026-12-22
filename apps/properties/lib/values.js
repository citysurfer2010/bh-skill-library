'use strict';
/** One input value → the stored value of its type, or a message naming the field. */
const { one } = require('./db');
const { fail } = require('./errors');
const { cleanIban, ibanValid, cleanBic, bicValid } = require('./format');
const { OBJECTS } = require('./model');
const { TEXT_MAX } = require('./model/fields');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (s) => DAY.test(s) && !Number.isNaN(Date.parse(s)) && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s;

/** id or number ("U-0001") of an active record → row */
function resolve(object, ref) {
  const s = String(ref ?? '').trim().toUpperCase();
  const row = /^\d+$/.test(s) ? one(`SELECT * FROM "${object}" WHERE id = ?`, Number(s)) : one(`SELECT * FROM "${object}" WHERE number = ?`, s);
  if (!row) throw fail(`${OBJECTS[object].label} ${s || ''} nicht gefunden`, 404);
  return row;
}

function parse(d, raw) {
  const no = (why) => fail(`${d.label}: ${why}`);
  if (raw === null || raw === undefined || raw === '') {
    if (d.required) throw no('fehlt');
    return null;
  }
  if (d.type === 'bool') return raw === true || raw === 1 || raw === '1' || raw === 'true' ? 1 : 0;
  if (d.type === 'int' || d.type === 'cents' || d.type === 'real') {
    const n = typeof raw === 'number' ? raw : Number(String(raw));
    if (!Number.isFinite(n) || (d.type !== 'real' && !Number.isSafeInteger(n))) throw no(d.type === 'cents' ? 'Betrag in ganzen Cent' : 'keine Zahl');
    if ((d.type === 'cents' && !d.signed && n < 0) || (d.min !== undefined && n < d.min) || (d.max !== undefined && n > d.max)) throw no('Wert außerhalb des Bereichs');
    return n;
  }
  const s = String(raw).trim();
  if (d.type === 'date') { if (!validDay(s)) throw no('Datum als JJJJ-MM-TT'); return s; }
  if (d.type === 'ref') {
    const row = resolve(d.ref, s);
    if (row.archived_at) throw no('ist archiviert');
    return row.id;
  }
  if (d.type === 'master') {
    const row = one(`SELECT * FROM ${d.master} WHERE key = ?`, s);
    if (!row || (d.scope && row.scope !== d.scope)) throw no('unbekannter Wert');
    return s;
  }
  if (d.type === 'enum') { if (!d.values[s]) throw no('unbekannter Wert'); return s; }
  if (d.type === 'contact') { if (!/^C\d{6}$/.test(s)) throw no('Kontaktnummer wie C000001'); return s; }
  if (d.type === 'doc') { if (!/^D\d{6}$/.test(s)) throw no('Dokumentnummer wie D000001'); return s; }
  if (d.type === 'iban') { if (!ibanValid(s)) throw no('Die Prüfsumme stimmt nicht'); return cleanIban(s); }
  if (d.type === 'bic') { if (!bicValid(s)) throw no('BIC mit 8 oder 11 Zeichen, z. B. MUSTDEFFXXX'); return cleanBic(s); }
  if (!s && d.required) throw no('fehlt');
  return s.slice(0, TEXT_MAX);
}

/** Input that is not understood is refused, never dropped. */
function only(input, names, what = 'Unbekannte Angabe') {
  const unknown = Object.keys(input || {}).find((k) => !names.includes(k));
  if (unknown) throw fail(`${what}: ${unknown}`);
}
const yes = (v) => v === true || v === 1 || v === '1' || v === 'true';

module.exports = { parse, resolve, only, yes, validDay };
