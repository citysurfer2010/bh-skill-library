'use strict';
/** Thin client for the search service. The key never appears in results or errors. */
const API = 'https://api.tavily.com';
const TIMEOUT_MS = 30_000;
let doFetch = (...a) => fetch(...a);
const setFetch = (f) => { doFetch = f; };
const hasKey = () => !!process.env.BH_TAVILY_API_KEY;

const REASON = { 401: 'Der Zugang zur Websuche ist ungültig', 429: 'Zu viele Suchen auf einmal, gleich noch einmal versuchen', 432: 'Das Monatsguthaben der Websuche ist verbraucht', 433: 'Das Monatsguthaben der Websuche ist verbraucht' };

async function call(path, body) {
  let res;
  try {
    res = await doFetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.BH_TAVILY_API_KEY}` }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch { throw new Error('Die Websuche antwortet nicht'); }
  if (!res.ok) throw new Error(REASON[res.status] || `Die Websuche meldet Status ${res.status}`);
  return res.json();
}

/** Only public pages: no internal names, addresses, logins or odd ports. → normalised URL or an error. */
function publicUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { throw new Error('Das ist keine gültige Adresse'); }
  const host = u.hostname.toLowerCase();
  if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.port) throw new Error('Nur öffentliche Webseiten');
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) && !/\.xn--[a-z0-9-]+$/.test(host)) throw new Error('Nur öffentliche Webseiten');
  if (/(^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host)) throw new Error('Nur öffentliche Webseiten');
  return u.href;
}

const ok = (text) => ({ content: [{ type: 'text', text }] });
const err = (text) => ({ content: [{ type: 'text', text }], isError: true });
const oneLine = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

module.exports = { call, publicUrl, hasKey, setFetch, ok, err, oneLine };
