'use strict';
/**
 * HTTP client for BH Keys. All paths prefixed with window.APP_BASE.
 * me() is cached for 60 s so the navbar is ready immediately on page changes. Secrets are never cached or stored.
 */
window.KeysApi = (() => {
  const BASE = (typeof window !== 'undefined' && window.APP_BASE) || '';

  async function req(method, url, body) {
    const opts = { method, credentials: 'same-origin', cache: 'no-store', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const r = await fetch(BASE + url, opts);
    const data = (r.headers.get('content-type') || '').includes('application/json') ? await r.json().catch(() => null) : null;
    if (!r.ok) throw Object.assign(new Error((data && data.error) || `HTTP ${r.status}`), { status: r.status });
    return data;
  }

  async function me() {
    try {
      const c = JSON.parse(sessionStorage.getItem('keys-me') || 'null');
      if (c && Date.now() - c.cachedAt < 60000) return c.user;
    } catch {/* cache miss */}
    const user = await req('GET', '/api/me');
    try { sessionStorage.setItem('keys-me', JSON.stringify({ user, cachedAt: Date.now() })); } catch {/* private mode */}
    return user;
  }

  const id = (v) => encodeURIComponent(v);
  return {
    me,
    status: () => req('GET', '/api/status'),
    list: () => req('GET', '/api/portals'),
    get: (ref) => req('GET', `/api/portals/${id(ref)}`),
    units: () => req('GET', '/api/units'),
    log: () => req('GET', '/api/log'),
    create: (body) => req('POST', '/api/portals', body),
    update: (ref, body) => req('PUT', `/api/portals/${id(ref)}`, body),
    remove: (ref) => req('DELETE', `/api/portals/${id(ref)}`),
    unlock: (ref) => req('POST', `/api/portals/${id(ref)}/unlock`, {}),
    allowLogin: (ref) => req('POST', `/api/portals/${id(ref)}/allow-login`, {}),
    allowHost: (ref, host) => req('POST', `/api/portals/${id(ref)}/allow-host`, { host }),
    reveal: (ref, field, copy) => req('POST', `/api/portals/${id(ref)}/reveal`, { field, copy }),
  };
})();
