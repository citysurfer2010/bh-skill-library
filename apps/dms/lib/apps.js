'use strict';
/**
 * The other apps of the platform, called for the user (act-as secret shared in the container, 21.12.2026):
 * finance takes invoices to pay (Zahlungen) and knows contracts (V000001) and flats (unit_key); contacts finds contacts (C000001).
 * Flats: /api/external/units (list) and /units/match?place=… (the flat a written address names, only if exactly one) in the finance app.
 */
const fs = require('fs');

const URLS = { finance: () => process.env.BH_FINANCE_URL || 'http://127.0.0.1:3302', contacts: () => process.env.BH_CONTACTS_URL || 'http://127.0.0.1:3303' };
const secret = () => fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim();

async function call(app, method, path, user, body) {
  const res = await fetch(`${URLS[app]()}/api/external${path}`, {
    method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(120_000),
    headers: { 'content-type': 'application/json', 'x-act-as-secret': secret(), 'x-act-as-email': user.email, 'x-act-as-role': user.role === 'admin' ? 'admin' : 'user' },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `${app}: HTTP ${res.status}`), { status: res.status });
  return data;
}

/** Invoice to pay → { id, duplicate } | { skipped } */
const handInvoice = (user, body) => call('finance', 'POST', '/payments', user, body);
/** Creditor by IBAN or name → contact | null */
async function matchContact(user, { name, iban }) {
  const q = new URLSearchParams({ name: name || '', iban: iban || '' });
  return (await call('contacts', 'GET', `/contacts/match?${q}`, user)).contact;
}
const createContact = (user, body) => call('contacts', 'POST', '/contacts', user, body);
const contacts = (user) => call('contacts', 'GET', '/contacts', user).then((r) => r.items);
/** Contract by its number at the partner → { number, title } | null */
async function matchContract(user, no) {
  if (!no) return null;
  return (await call('finance', 'GET', `/contracts/match?no=${encodeURIComponent(no)}`, user)).contract;
}
const contracts = (user) => call('finance', 'GET', '/contracts', user).then((r) => r.items);

/** Flats of the finance app → [{ unit_key, label }] */
const units = (user) => call('finance', 'GET', '/units', user).then((r) => r.items);
/** The flat a written place names ("Musterstraße 3a, Wohnung 27") → { unit_key, label } | null; only when it is unambiguous */
async function matchUnit(user, place) {
  if (!String(place || '').trim()) return null;
  return (await call('finance', 'GET', `/units/match?place=${encodeURIComponent(place)}`, user)).unit;
}

module.exports = { handInvoice, matchContact, createContact, contacts, matchContract, contracts, units, matchUnit };
