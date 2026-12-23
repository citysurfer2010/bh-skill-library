'use strict';
/** Tools of the central MCP gateway on behalf of the signed-in person (pattern apps/zottel/lib/gateway.js). Used for reading only. */
const fs = require('fs');

const URL_MCP = () => process.env.BH_MCP_URL || 'http://mcp-gateway:18800/mcp';
const read = (file) => fs.readFileSync(file, 'utf8').trim();

async function realRpc(email, method, params) {
  const res = await fetch(URL_MCP(), {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${read(process.env.BH_GATEWAY_TOKEN_FILE || '/etc/devbox/llm/token')}`,
      'x-act-as': String(email).split('@')[0].toLowerCase(),
      'x-act-as-secret': read(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret'),
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await res.json().catch(() => null);
  if (!body || body.error) throw new Error(body?.error?.message || body?.error || `Gateway antwortet nicht (${res.status})`);
  return body.result;
}

let rpc = realRpc;
const setRpc = (fn) => { rpc = fn || realRpc; };

/** → text of the tool. An error the tool itself reports carries .fromTool. */
async function callTool(email, name, args) {
  const result = await rpc(email, 'tools/call', { name, arguments: args });
  const text = (result?.content || []).map((c) => c.text || '').join('\n');
  if (result?.isError) throw Object.assign(new Error(text || 'Werkzeug meldet einen Fehler'), { fromTool: true });
  return text;
}

module.exports = { callTool, setRpc };
