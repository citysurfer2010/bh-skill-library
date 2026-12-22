'use strict';
/** The other apps of the platform, asked for the user (act-as secret shared in the container, pattern apps/dms/lib/apps.js). */
const { secret } = require('./app-caller');
const { fail } = require('./errors');

const URLS = {
  finance: () => process.env.BH_FINANCE_URL || 'http://127.0.0.1:3302',
  contacts: () => process.env.BH_CONTACTS_URL || 'http://127.0.0.1:3303',
  dms: () => process.env.BH_DMS_URL || 'http://127.0.0.1:3304',
  dispatch: () => process.env.BH_DISPATCH_URL || 'http://127.0.0.1:3307',
};

const NAMES = { finance: 'BH Finanzen', contacts: 'BH Kontakte', dms: 'BH DMS', dispatch: 'BH Versand' };

/** → the answer (JSON, or the text of an image); `user` is the person it is done for. */
async function call(app, method, path, user, body) {
  const s = secret();
  if (!s) throw fail('App-Schlüssel fehlt', 502);
  let res;
  try {
    res = await fetch(`${URLS[app]()}/api/external${path}`, {
      method, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15_000),
      headers: { 'x-act-as-secret': s, 'x-act-as-email': user.email, 'x-act-as-role': 'admin', ...(body ? { 'content-type': 'application/json' } : {}) },
    });
  } catch { throw fail(`${NAMES[app]} ist gerade nicht erreichbar`, 502); }
  if (res.ok && (res.headers.get('content-type') || '').startsWith('image/')) return res.text();
  const data = await res.json().catch(() => null);
  // the other app's own refusal (e.g. a wrong IBAN) stays what it is, everything else is a gateway problem
  if (!res.ok || !data) throw fail(data?.error || `${NAMES[app]} antwortet nicht (${res.status})`, [400, 404, 409].includes(res.status) ? res.status : 502);
  return data;
}
const get = (app, path, user) => call(app, 'GET', path, user);

module.exports = { get, call };
