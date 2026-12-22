'use strict';
/**
 * Client of the properties app (apps/properties, /api/external). The gateway starts one process per person with HOME=…/<name>;
 * the app accepts that name with the act-as secret only for an admin it has seen in the browser. No rules live here.
 */
const path = require('path');

async function call(method, route, { query = {}, body } = {}) {
  const base = (process.env.BH_PROPERTIES_URL || '').replace(/\/$/, '');
  if (!base || !process.env.BH_ACT_AS_SECRET) throw new Error('Immobilien-Werkzeuge sind nicht eingerichtet (BH_PROPERTIES_URL/BH_ACT_AS_SECRET fehlen).');
  const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => [k, String(v)]));
  const r = await fetch(`${base}/api/external${route}${qs.toString() ? `?${qs}` : ''}`, {
    method,
    headers: { 'x-act-as-secret': process.env.BH_ACT_AS_SECRET, 'x-act-as-user': path.basename(process.env.HOME || ''), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `Immobilien antwortet mit ${r.status}`);
  return data;
}

const PARAM = { ':list': 'list', ':object': 'object', ':ref': 'number', ':item': 'item' };

/**
 * A tool for one route: `:list`, `:object`, `:ref` and `:item` come from args.list, args.object, args.number and args.item; args.fields and args.filter are spread
 * out. GET and DELETE send the rest as query, others as body.
 */
function tool(name, method, route, description, properties = {}, required = []) {
  return {
    name, description, route: [method.toLowerCase(), route],
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
    handler: async (args) => {
      const unknown = Object.keys(args || {}).find((k) => !Object.hasOwn(properties, k));
      if (unknown) throw new Error(`Unbekannte Angabe: ${unknown}`);
      const { fields, filter, ...rest } = args || {};
      const values = { ...fields, ...filter, ...rest };
      let url = route;
      for (const [mark, key] of Object.entries(PARAM)) {
        if (!url.includes(mark)) continue;
        if (!rest[key]) throw new Error(`${key} fehlt`);
        url = url.replace(mark, encodeURIComponent(rest[key]));
        delete values[key];
      }
      const out = await call(method, url, ['GET', 'DELETE'].includes(method) ? { query: values } : { body: values });
      return { content: [{ type: 'text', text: JSON.stringify(out) }] };
    },
  };
}

module.exports = { tool };
