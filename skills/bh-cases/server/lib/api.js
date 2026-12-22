'use strict';
/**
 * Client of the cases app (apps/cases, /api/external). The gateway starts one process per person with HOME=…/<name>;
 * the app accepts that name with the act-as secret only for an admin it has seen in the browser. No rules live here.
 */
const path = require('path');

async function call(method, route, { query = {}, body } = {}) {
  const base = (process.env.BH_CASES_URL || '').replace(/\/$/, '');
  if (!base || !process.env.BH_ACT_AS_SECRET) throw new Error('Vorgänge-Werkzeuge sind nicht eingerichtet (BH_CASES_URL/BH_ACT_AS_SECRET fehlen).');
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]));
  const r = await fetch(`${base}/api/external${route}${qs.toString() ? `?${qs}` : ''}`, {
    method,
    headers: { 'x-act-as-secret': process.env.BH_ACT_AS_SECRET, 'x-act-as-user': path.basename(process.env.HOME || ''), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Vorgänge antworten mit ${r.status}`);
  return data;
}

/** A tool for one route of the app: `:ref` comes from args.number, GET and DELETE send the rest as query, others as body. */
function tool(name, method, route, description, properties, required = []) {
  return {
    name, description, route: [method.toLowerCase(), route],
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    handler: async (args) => {
      const { number, ...rest } = args || {};
      const url = route.replace(':ref', encodeURIComponent(number || ''));
      if (route.includes(':ref') && !number) throw new Error('number fehlt (V000001)');
      const out = await call(method, url, ['GET', 'DELETE'].includes(method) ? { query: rest } : { body: rest });
      return { content: [{ type: 'text', text: JSON.stringify(out) }] };
    },
  };
}

module.exports = { tool };
