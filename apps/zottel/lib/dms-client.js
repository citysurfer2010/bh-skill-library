'use strict';
/**
 * Talks to the DMS in the same container on behalf of a user: the act-as secret the apps share, the user's address and role.
 * Zottel hands over the attachments of invoice mails (POST /api/external/documents); the DMS decides itself where they belong.
 */
const fs = require('fs');

const BASE = () => process.env.BH_DMS_URL || 'http://127.0.0.1:3304'; // inside the container the app has no /dms prefix (the proxy strips it)
const secret = () => fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim();

/** → { number, status, duplicate }; throws { status } (409 = no inbox folder set up or a run in progress) */
async function hand(email, role, body) {
  const res = await fetch(`${BASE()}/api/external/documents`, {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(170_000),
    headers: { 'content-type': 'application/json', 'x-act-as-secret': secret(), 'x-act-as-email': email, 'x-act-as-role': role === 'admin' ? 'admin' : 'user' },
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error || `DMS antwortet nicht (${res.status})`), { status: res.status });
  return data;
}

module.exports = { hand, BASE };
