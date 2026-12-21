'use strict';
/**
 * Whose mails are filed without a question: the person's own account address and the addresses under "Immer ablegen von"
 * (a scanner, a company address). Only the real address of "Name <address>" counts, never the display name.
 */
const { getDb } = require('./db');

const MAX = 20;
const ADDRESS = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

function list(email) {
  const r = getDb().prepare('SELECT always_from FROM invoice_watch WHERE user_email = ?').get(email);
  return r?.always_from ? JSON.parse(r.always_from) : [];
}

/** value = array or one text with an address per line → the list as it would be stored; throws { status: 400 } */
function clean(value) {
  const entries = (Array.isArray(value) ? value : String(value ?? '').split(/[\n,;]+/)).map((v) => String(v).trim().toLowerCase()).filter(Boolean);
  const out = [...new Set(entries)];
  const bad = out.find((a) => a.length > 254 || !ADDRESS.test(a));
  const fail = (message) => Object.assign(new Error(message), { status: 400 });
  if (bad) throw fail(`Keine gültige E-Mail-Adresse: ${bad.slice(0, 80)}`);
  if (out.length > MAX) throw fail(`Höchstens ${MAX} Adressen`);
  return out;
}

/** → the stored list */
function save(email, value) {
  const next = clean(value);
  getDb().prepare('INSERT OR IGNORE INTO invoice_watch (user_email) VALUES (?)').run(email);
  getDb().prepare('UPDATE invoice_watch SET always_from = ? WHERE user_email = ?').run(JSON.stringify(next), email);
  return next;
}

/** "Name <a@b.de>" → "a@b.de"; anything with several addresses counts as none. */
function addressOf(from) {
  const bare = String(from || '').replace(/"(?:\\.|[^"\\])*"/g, '').trim();
  if (bare.includes(',') || bare.indexOf('<') !== bare.lastIndexOf('<')) return '';
  return (bare.includes('<') ? /<([^<>]*)>$/.exec(bare)?.[1] || '' : bare).trim().toLowerCase();
}

const isOwn = (email, from) => { const a = addressOf(from); return !!a && (a === String(email).toLowerCase() || list(email).includes(a)); };

module.exports = { list, clean, save, addressOf, isOwn };
