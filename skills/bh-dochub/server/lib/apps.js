'use strict';
/**
 * The BH apps this skill uses (/api/external). Vorgänge and Immobilien take the gateway user and check that this is an admin.
 * The DMS only takes an e-mail address: it is the one BH Vorgänge knows for this user, never one from an argument.
 */
const path = require('path');

const BASE = { cases: 'BH_CASES_URL', properties: 'BH_PROPERTIES_URL', dms: 'BH_DMS_URL' };
const LABEL = { cases: 'BH Vorgänge', properties: 'BH Immobilien', dms: 'BH DMS' };
const user = () => path.basename(process.env.HOME || '');

async function call(app, method, route, { query, body, as } = {}) {
  const base = (process.env[BASE[app]] || '').replace(/\/$/, '');
  if (!base || !process.env.BH_ACT_AS_SECRET) throw new Error(`${LABEL[app]} ist nicht eingerichtet (${BASE[app]}/BH_ACT_AS_SECRET fehlen).`);
  const who = as ? { 'x-act-as-email': as, 'x-act-as-role': 'admin' } : { 'x-act-as-user': user() };
  const qs = query ? `?${new URLSearchParams(query)}` : '';
  const r = await fetch(`${base}/api/external${route}${qs}`, {
    method,
    headers: { 'x-act-as-secret': process.env.BH_ACT_AS_SECRET, ...who, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `${LABEL[app]} antwortet mit ${r.status}`);
  return data;
}

/** → the address of the calling admin; refuses when it is not exactly one. */
async function email() {
  const meta = await call('cases', 'GET', '/case-types');
  const hits = (meta.people || []).filter((p) => String(p.email).split('@')[0].toLowerCase() === user().toLowerCase());
  if (hits.length !== 1) throw new Error('Bitte einmal BH Vorgänge im Browser als Admin öffnen, dann funktioniert das DMS');
  return hits[0].email;
}

const dms = async (method, route, opts = {}) => call('dms', method, route, { ...opts, as: await email() });
const cases = (method, route, opts) => call('cases', method, route, opts);
const properties = (method, route, opts) => call('properties', method, route, opts);

module.exports = { dms, cases, properties };
