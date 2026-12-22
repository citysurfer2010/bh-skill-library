'use strict';
/** Checks what comes from the form. Error messages name the field, never the value. */
const fail = (message) => Object.assign(new Error(message), { status: 400, code: 'invalid_input', known: true });
const { originsFrom } = require('./hosts');
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function str(v, name, max, { required = false, trim = true } = {}) {
  if (v == null) v = '';
  if (typeof v !== 'string') throw fail(`${name}: ungültiger Wert`);
  const s = trim ? v.trim() : v;
  if (required && !s) throw fail(`${name} fehlt`);
  if (s.length > max) throw fail(`${name} ist zu lang (höchstens ${max} Zeichen)`);
  return s;
}

function address(v) {
  const raw = str(v, 'Adresse', 2000, { required: true });
  let u; try { u = new URL(raw); } catch { throw fail('Adresse ist keine gültige Internetadresse'); }
  if (u.protocol !== 'https:') throw fail('Die Adresse muss mit https:// beginnen');
  if (u.username || u.password) throw fail('Die Adresse darf keinen Benutzernamen und kein Passwort enthalten');
  return { url: u.href, origin: u.origin };
}

function date(v, name) {
  const s = str(v, name, 10);
  if (s && (!DATE.test(s) || Number.isNaN(Date.parse(s)) || new Date(s).toISOString().slice(0, 10) !== s)) throw fail(`${name}: kein gültiges Datum`);
  return s;
}

/**
 * → { name, url, origin, username, provider, valid_from, valid_to, auto, bank?, password?, note?, units? }.
 * password: undefined or '' keeps the stored one (required when creating). note: undefined keeps, '' removes.
 */
function parse(body, { creating }) {
  const b = body && typeof body === 'object' ? body : {};
  const out = {
    name: str(b.name, 'Name', 100, { required: true }), ...address(b.url),
    username: str(b.username, 'Benutzername', 200, { required: true }),
    provider: str(b.provider, 'Verwalter/Anbieter', 100),
    valid_from: date(b.valid_from, 'Zeitraum von'), valid_to: date(b.valid_to, 'Zeitraum bis'),
    auto: b.auto === true ? 1 : 0,
  };
  if (out.valid_from && out.valid_to && out.valid_from > out.valid_to) throw fail('Zeitraum: „von“ liegt nach „bis“');
  // Left out means unchanged: an older page must not switch the strict session off.
  if (b.bank !== undefined) out.bank = b.bank === true ? 1 : 0;
  const password = str(b.password, 'Passwort', 500, { trim: false, required: creating });
  if (password) out.password = password;
  if (b.note !== undefined) out.note = str(b.note, 'Notiz', 5000, { trim: false });
  if (b.origins !== undefined) {
    const origins = originsFrom(b.origins);
    if (!origins) throw fail('Weitere Adressen: höchstens 10, jede nur https://name ohne Pfad und ohne Anmeldedaten');
    out.origins = origins.filter((o) => o !== out.origin);
  }
  if (b.units !== undefined) {
    if (!Array.isArray(b.units) || b.units.length > 50 || b.units.some((k) => typeof k !== 'string' || !k || k.length > 200)) throw fail('Wohnungen: ungültige Auswahl');
    out.units = [...new Set(b.units)];
  }
  return out;
}

module.exports = { parse };
