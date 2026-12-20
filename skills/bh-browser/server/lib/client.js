'use strict';
/** Talks to the bh-browser worker. The user is the folder name of this process' HOME: the gateway gives every user a home of their own. */
const path = require('path');

const url = () => process.env.BH_BROWSER_URL || '';
const token = () => process.env.BH_BROWSER_TOKEN || '';
const hasKey = () => !!(url() && token());
const userName = () => path.basename(process.env.HOME || '').toLowerCase();
const TIMEOUT_MS = 100_000;

let transport = async (route, body) => {
  const res = await fetch(`${url()}${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token()}`, 'x-user': userName() },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};
const setTransport = (fn) => { transport = fn; };

/** → the answer of the worker as JSON text. Errors carry the worker's message in German. */
async function call(route, body) {
  const { status, json } = await transport(route, body);
  if (status >= 200 && status < 300 && json) return JSON.stringify(json);
  throw new Error(json?.error || `Der Browser-Dienst antwortet nicht (${status})`);
}

const ok = (text) => ({ content: [{ type: 'text', text: String(text) }] });
const err = (text) => ({ content: [{ type: 'text', text: `Fehler: ${text}` }], isError: true });
module.exports = { call, hasKey, userName, setTransport, ok, err };
