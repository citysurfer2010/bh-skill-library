'use strict';
/** HTTP client for BH Vorgänge. All paths prefixed with window.APP_BASE; errors carry status and data (code). */
window.CasesApi = (() => {
  const BASE = (typeof window !== 'undefined' && window.APP_BASE) || '';

  async function req(method, url, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const r = await fetch(BASE + url, opts);
    const data = (r.headers.get('content-type') || '').includes('application/json') ? await r.json().catch(() => null) : null;
    if (!r.ok) throw Object.assign(new Error(data?.error || `HTTP ${r.status}`), { status: r.status, data });
    return data;
  }
  const one = (n) => `/api/cases/${encodeURIComponent(n)}`;
  const query = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v)).toString();

  return {
    me: () => req('GET', '/api/me'),
    meta: () => req('GET', '/api/case-types'),
    saveType: (key, body) => req('PUT', `/api/case-types/${encodeURIComponent(key)}`, body),
    targets: (kind, q) => req('GET', `/api/link-targets?${query({ kind, q })}`),
    list: (filter) => req('GET', `/api/cases?${query(filter)}`),
    get: (n) => req('GET', one(n)),
    create: (body) => req('POST', '/api/cases', body),
    update: (n, body) => req('PATCH', one(n), body),
    remove: (n) => req('DELETE', one(n)),
    createSub: (n, body) => req('POST', `${one(n)}/subcases`, body),
    comment: (n, text) => req('POST', `${one(n)}/comments`, { text }),
    document: (n, body) => req('PUT', `${one(n)}/documents`, body),
    link: (n, body) => req('POST', `${one(n)}/links`, body),
    unlink: (n, kind, ref) => req('DELETE', `${one(n)}/links?${query({ kind, ref })}`),
  };
})();
