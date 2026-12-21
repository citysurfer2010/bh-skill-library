'use strict';
/** Additional addresses of a portal (a login on another host): https origins without path, query or credentials. */

/** "login.beispiel.de" or "https://login.beispiel.de" → the host, '' for anything else */
function hostOf(value) {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 255) return '';
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return ''; }
  const plain = u.protocol === 'https:' && !u.username && !u.password && u.pathname === '/' && !u.search && !u.hash;
  return plain && u.hostname.includes('.') ? u.host : '';
}

/** list of addresses → unique origins | null when the list or one entry is not acceptable */
function originsFrom(list) {
  if (!Array.isArray(list) || list.length > 10) return null;
  const out = list.map((v) => (typeof v === 'string' && /^https:\/\//i.test(v.trim()) ? hostOf(v) : ''));
  return out.every(Boolean) ? [...new Set(out.map((h) => `https://${h}`))] : null;
}

module.exports = { hostOf, originsFrom };
