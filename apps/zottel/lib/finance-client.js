'use strict';
/**
 * Talks to the finance app (Zahlungen) in the same container on behalf of a user: the act-as secret the apps share,
 * the user's address and role. Finance decides by its own access list whether that user may create payment orders.
 */
const fs = require('fs');

const BASE = () => process.env.BH_FINANCE_URL || 'http://127.0.0.1:3302' // inside the container the app has no /finance prefix (the proxy strips it);
const secret = () => fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim();

async function call(method, path, email, role, body) {
  const res = await fetch(`${BASE()}/api/external/payments${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-act-as-secret': secret(), 'x-act-as-email': email, 'x-act-as-role': role === 'admin' ? 'admin' : 'user' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(120_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `Finanzen antworten nicht (${res.status})`), { status: res.status });
  return data;
}

/** → { id, duplicate, payment } | { skipped: 'not_invoice' | 'already_paid' } */
const hand = (email, role, body) => call('POST', '', email, role, body);
/** May this user create payment orders? */
const may = (email, role) => call('GET', '/may', email, role).then(() => true, (e) => (e.status === 403 ? false : Promise.reject(e)));

module.exports = { hand, may, BASE };
