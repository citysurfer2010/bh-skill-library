'use strict';
/** What has to hold before a letter is released: where it goes, whether the tenancy still is the settled one, which account it names. */
const { one } = require('./db');
const { overlap } = require('./dates');

const UNKNOWN = 'Neue Anschrift unbekannt, Versand nur per E-Mail';
const DIFFERENT = 'Die neuen Anschriften der Mieter weichen voneinander ab, Versand nur per E-Mail';

/** Spelling does not make another address: "Muster Str. 3 a" and "musterstraße 3a" are the same, with the same postcode. */
const addressKey = (street, zip) => `${String(street || '').toLowerCase().replace(/ß/g, 'ss').replace(/str(asse|\.)?(?![a-zäöü])/g, 'str').replace(/[^a-z0-9äöü]/g, '')}|${String(zip || '').trim()}`;

/**
 * A tenant who moved out without a forwarding address at the tenancy: the new address of the contact, if it is another one than
 * the flat. Without one, or with several different ones, only a letter that goes by e-mail alone may still be released.
 */
function movedTarget(agreement, tenants, building, flatStreet) {
  const flat = addressKey(flatStreet, building?.zip);
  const found = new Map();
  for (const t of tenants.filter((x) => x.street && x.zip && x.city)) if (addressKey(t.street, t.zip) !== flat) found.set(addressKey(t.street, t.zip), t);
  if (found.size === 1) {
    const [t] = found.values();
    return { target: { extra: [], street: t.street, zip: t.zip, city: t.city, country: t.country } };
  }
  if (agreement.delivery === 'email' && tenants.some((t) => t.email) && building?.zip && building.city) {
    return { target: { extra: [], street: flatStreet, zip: building.zip, city: building.city, country: '' }, hint: found.size ? DIFFERENT : UNKNOWN, unknown: true };
  }
  return { target: null, problem: found.size ? 'Die Mieter haben verschiedene neue Anschriften. Bitte eine Nachsendeanschrift eintragen.' : 'Der Mieter ist ausgezogen und es gibt keine neue Anschrift. Bitte eine Nachsendeanschrift eintragen.' };
}

/**
 * Start, end and way of settling must still be those of the release of the statement: the history of the tenancy says what they
 * were then. A later move-out, after the period, changes nothing about the period.
 */
function basisChanged(row, agreement) {
  const released = one("SELECT id FROM events WHERE object = 'utility_statement' AND record = ? AND field = 'status' AND new_value = 'released' ORDER BY id DESC LIMIT 1", row.id);
  if (!released) return false;
  const then = (field) => {
    const later = one("SELECT old_value FROM events WHERE object = 'agreement' AND record = ? AND field = ? AND id > ? ORDER BY id LIMIT 1", agreement.id, field, released.id);
    return later ? later.old_value || null : agreement[field] || null;
  };
  const period = { from: row.period_from, to: row.period_to };
  const usage = (start, end) => JSON.stringify(overlap(period, { from: start, to: end }));
  return usage(then('start_on'), then('end_on')) !== usage(agreement.start_on, agreement.end_on)
    || ['utility_arrangement', 'heating_arrangement'].some((f) => then(f) !== (agreement[f] || null));
}

/** More than one valid rent account where the letter takes its account from: the person should see which one it names. */
function rentAccountHint(agreement, unit, account, day) {
  const id = { agreement: agreement.id, unit: unit.id, building: unit.building, property: one('SELECT property FROM building WHERE id = ?', unit.building).property }[account.level];
  const { n } = one(`SELECT count(DISTINCT z.bank_account) AS n FROM account_assignment z JOIN bank_account b ON b.id = z.bank_account
    WHERE z.purpose = 'rent' AND z."${account.level}" = ? AND z.archived_at IS NULL AND b.archived_at IS NULL AND (b.valid_from IS NULL OR b.valid_from <= ?) AND (b.valid_to IS NULL OR b.valid_to >= ?)
    AND (z.valid_from IS NULL OR z.valid_from <= ?) AND (z.valid_to IS NULL OR z.valid_to >= ?)`, id, day, day, day, day);
  return n > 1 ? `Mehrere gültige Mietkonten: im Brief steht ${account.iban} (${account.label || account.holder}). Bitte prüfen.` : null;
}

module.exports = { addressKey, movedTarget, basisChanged, rentAccountHint };
