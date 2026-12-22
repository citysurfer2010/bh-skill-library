'use strict';
/**
 * HTTP client for Kontakte. All paths prefixed with window.APP_BASE.
 * me() is cached for 60 s so the navbar is ready immediately on page changes.
 */
window.ContactsApi = (() => {
  const BASE = (typeof window !== 'undefined' && window.APP_BASE) || '';

  async function req(method, url, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const fullUrl = url.startsWith('/') ? (BASE + url) : url;
    const r = await fetch(fullUrl, opts);
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await r.json().catch(() => null) : null;
    if (!r.ok) {
      const msg = (data && data.error) || `HTTP ${r.status}`;
      const err = new Error(msg); err.status = r.status; err.data = data;
      throw err;
    }
    return data;
  }

  async function me() {
    try {
      const raw = sessionStorage.getItem('contacts-me');
      if (raw) {
        const c = JSON.parse(raw);
        if (c && c._cachedAt && Date.now() - c._cachedAt < 60000) {
          const { _cachedAt, ...user } = c;
          return user;
        }
      }
    } catch {/* cache miss */}
    const fresh = await req('GET', '/api/me');
    try { sessionStorage.setItem('contacts-me', JSON.stringify({ ...fresh, _cachedAt: Date.now() })); } catch {}
    return fresh;
  }

  const q = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')).toString();
  return {
    me, req,
    list: (o = {}) => req('GET', `/api/contacts?${q(o)}`),
    get: (ref) => req('GET', `/api/contacts/${encodeURIComponent(ref)}`),
    create: (body) => req('POST', '/api/contacts', body),
    update: (ref, body) => req('PATCH', `/api/contacts/${encodeURIComponent(ref)}`, body),
    link: (ref, body) => req('POST', `/api/contacts/${encodeURIComponent(ref)}/links`, body),
    unlink: (id) => req('DELETE', `/api/links/${id}`),
    addAddress: (ref, body) => req('POST', `/api/contacts/${encodeURIComponent(ref)}/addresses`, body),
    correctAddress: (ref, id, body) => req('PATCH', `/api/contacts/${encodeURIComponent(ref)}/addresses/${id}`, body),
    endAddress: (ref, id, body) => req('POST', `/api/contacts/${encodeURIComponent(ref)}/addresses/${id}/end`, body),
    removeAddress: (ref, id) => req('DELETE', `/api/contacts/${encodeURIComponent(ref)}/addresses/${id}`),
    meta: () => req('GET', '/api/contact-meta'),
    suggestions: () => req('GET', '/api/suggestions'),
    refresh: () => req('POST', '/api/suggestions/refresh'),
    accept: (id, body = {}) => req('POST', `/api/suggestions/${id}/accept`, body),
    dismiss: (id) => req('POST', `/api/suggestions/${id}/dismiss`),
  };
})();
