'use strict';
/** Tools of the central MCP gateway, always run on behalf of the signed-in person (pattern apps/zottel/lib/gateway.js). */
const fs = require('fs');

const URL_MCP = process.env.BH_MCP_URL || 'http://mcp-gateway:18800/mcp';
const TOKEN_FILE = process.env.BH_GATEWAY_TOKEN_FILE || '/etc/devbox/llm/token';
const SECRET_FILE = process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret';
const TIMEOUT_MS = 110_000;

const gatewayUser = (email) => String(email).split('@')[0].toLowerCase();

async function realRpc(email, method, params) {
  const headers = {
    'content-type': 'application/json',
    authorization: `Bearer ${fs.readFileSync(TOKEN_FILE, 'utf8').trim()}`,
    'x-act-as': gatewayUser(email),
    'x-act-as-secret': fs.readFileSync(SECRET_FILE, 'utf8').trim(),
  };
  const res = await fetch(URL_MCP, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(TIMEOUT_MS) });
  const body = await res.json().catch(() => null);
  if (!body) throw new Error(`Gateway antwortet nicht (${res.status})`);
  // answered before any tool ran
  if ([401, 413].includes(res.status)) throw Object.assign(new Error(`Gateway lehnt ab (${res.status})`), { notRun: true });
  if (body.error) throw Object.assign(new Error(typeof body.error === 'string' ? body.error : body.error.message), { notRun: body.error.code === -32601 });
  return body.result;
}

let rpc = realRpc;
const setRpc = (fn) => { rpc = fn || realRpc; };

/** → text of the tool. A tool error carries .fromTool. */
async function callTool(email, name, args) {
  const result = await rpc(email, 'tools/call', { name, arguments: args || {} });
  const text = (result?.content || []).map((c) => c.text || '').join('\n');
  if (result?.isError) throw Object.assign(new Error(text || 'Werkzeug meldet einen Fehler'), { fromTool: true });
  return text;
}

/**
 * Did the call certainly have no effect? Only then may a delivery count as failed; anything else is "unklar" and is never
 * repeated on its own (timeout, broken connection, 5xx, an answer we do not understand).
 */
function certainlyNotSent(e) {
  if (e.notRun) return true;
  if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(e.cause?.code)) return true;
  if (!e.fromTool) return false;
  const status = /(?:gmail\.send Fehler|LetterXpress) (\d{3})/.exec(e.message)?.[1];
  if (status) return Number(status) >= 400 && Number(status) < 500 && status !== '408';
  return /Anhang ohne Inhalt|Anhänge sind zusammen größer|Das ist kein PDF|pdfBase64 fehlt|größer als 50 MB|Einschreiben geht nur|Unbekanntes Tool/.test(e.message);
}

module.exports = { callTool, setRpc, certainlyNotSent, gatewayUser };
