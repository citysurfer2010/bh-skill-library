'use strict';
/** The one gateway tool this app calls: browser_login, on behalf of the entry's owner, with sealed content only. */
const fs = require('fs');

const URL_MCP = process.env.BH_MCP_URL || 'http://mcp-gateway:18800/mcp';
const TOKEN_FILE = process.env.BH_GATEWAY_TOKEN_FILE || '/etc/devbox/llm/token';
const SECRET_FILE = process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret';
const TIMEOUT_MS = 110_000;

// The same rule the platform uses to name a user's workspace; the browser worker sees this name as x-user.
const gatewayUser = (email) => String(email).split('@')[0].toLowerCase();

async function realCall(user, name, args) {
  const res = await fetch(URL_MCP, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${fs.readFileSync(TOKEN_FILE, 'utf8').trim()}`,
      'x-act-as': user,
      'x-act-as-secret': fs.readFileSync(SECRET_FILE, 'utf8').trim(),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!body || body.error || body.result?.isError) throw new Error('gateway');
  return (body.result?.content || []).map((c) => c.text || '').join('\n');
}

let impl = realCall;
const setImpl = (fn) => { impl = fn || realCall; };
/** → the tool's text answer; throws without details (nothing of the answer may reach a log). */
const browserLogin = (email, sealed) => impl(gatewayUser(email), 'browser_login', { sealed });

module.exports = { browserLogin, gatewayUser, setImpl };
