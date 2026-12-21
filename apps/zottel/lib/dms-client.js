'use strict';
/**
 * Talks to the DMS in the same container on behalf of a user: the act-as secret the apps share, the user's address and role.
 * Zottel hands over mails and their attachments (POST /api/external/documents); the DMS decides itself where they belong and
 * answers at once, reading and filing go on in the background (GET …/mail/<id> says how far it is).
 */
const fs = require('fs');

const BASE = () => process.env.BH_DMS_URL || 'http://127.0.0.1:3304'; // inside the container the app has no /dms prefix (the proxy strips it)
const secret = () => fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim();

async function call(method, path, email, role, body, timeout) {
  const res = await fetch(`${BASE()}/api/external/documents${path}`, {
    method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
    headers: { 'content-type': 'application/json', 'x-act-as-secret': secret(), 'x-act-as-email': email, 'x-act-as-role': role === 'admin' ? 'admin' : 'user' },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `DMS antwortet nicht (${res.status})`), { status: res.status });
  return data;
}

/** → { number, status, duplicate }; throws { status } (409 = no inbox folder set up or a run in progress) */
const hand = (email, role, body) => call('POST', '', email, role, body, 120_000);
/** → { documents: [{ number, status, part, title, doc_type, payable, url, problem }] } of one mail */
const ofMail = (email, role, messageId) => call('GET', `/mail/${encodeURIComponent(messageId)}`, email, role, null, 30_000);

module.exports = { hand, ofMail, BASE };
