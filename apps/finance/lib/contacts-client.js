'use strict';
/** The contacts app (21.12.2026) for contract partners: search and read as the logged-in user (act-as, admins only). */
const fs = require('fs');

const BASE = () => process.env.BH_CONTACTS_URL || 'http://127.0.0.1:3303';
function secret() { try { return fs.readFileSync(process.env.BH_ACT_AS_FILE || '/etc/devbox/llm/act-as-secret', 'utf8').trim(); } catch { return ''; } }

async function call(path, user) {
  const s = secret(); if (!s) throw Object.assign(new Error('Kontakte nicht erreichbar (App-Schlüssel fehlt)'), { status: 502 });
  const r = await fetch(`${BASE()}/api/external${path}`, { headers: { 'x-act-as-secret': s, 'x-act-as-email': user.email, 'x-act-as-role': user.role === 'admin' ? 'admin' : 'user' }, signal: AbortSignal.timeout(8000) });
  const data = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error(data?.error || `Kontakte: HTTP ${r.status}`), { status: [403, 404].includes(r.status) ? r.status : 502 });
  return data;
}

/** → [{ number, name, type, roles, city }] */
const partners = async (user, q = '') => (await call(`/contacts${q ? `?q=${encodeURIComponent(q)}` : ''}`, user)).items.map((c) => ({ number: c.number, name: c.name, type: c.type, roles: c.roles, city: c.city, aliases: c.aliases }));
const get = (user, number) => call(`/contacts/${encodeURIComponent(number)}`, user);

module.exports = { partners, get };
