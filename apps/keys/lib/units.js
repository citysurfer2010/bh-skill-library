'use strict';
/** Flats of the finance app (GET /api/external/units, unit_key + label) for one person. Finance decides who may see them. */
const { secret } = require('./app-caller');

const url = () => process.env.BH_FINANCE_URL || 'http://127.0.0.1:3302';

/** → [{ unit_key, label }] | null when finance cannot be asked (down, or no access for this person). */
async function unitsFor(user) {
  try {
    const res = await fetch(`${url()}/api/external/units`, {
      headers: { 'x-act-as-secret': secret(), 'x-act-as-email': user.email, 'x-act-as-role': user.role === 'admin' ? 'admin' : 'user' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    return (await res.json()).items.map((u) => ({ unit_key: String(u.unit_key), label: String(u.label) }));
  } catch { return null; }
}

/** Chosen keys → entries with the label from finance (never from the client). Already stored ones stay choosable. */
async function chosen(user, keys, stored = []) {
  if (!keys) return undefined;
  const known = new Map(stored.map((u) => [u.unit_key, u]));
  if (keys.some((k) => !known.has(k))) for (const u of (await unitsFor(user)) || []) known.set(u.unit_key, u);
  if (keys.some((k) => !known.has(k))) throw Object.assign(new Error('Wohnungen: Diese Auswahl kennen die Finanzen nicht'), { status: 400, code: 'invalid_input', known: true });
  return keys.map((k) => known.get(k));
}

module.exports = { unitsFor, chosen };
