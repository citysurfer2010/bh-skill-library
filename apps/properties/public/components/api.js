'use strict';
/** HTTP client of BH Immobilien. All paths prefixed with window.APP_BASE; errors carry status and data. */
window.PropApi = (() => {
  const BASE = (typeof window !== 'undefined' && window.APP_BASE) || '';

  async function req(method, url, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const r = await fetch(BASE + url, opts);
    const data = (r.headers.get('content-type') || '').includes('application/json') ? await r.json().catch(() => null) : null;
    if (!r.ok) throw Object.assign(new Error(data?.error || `HTTP ${r.status}`), { status: r.status, data });
    return data;
  }
  const query = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
  const enc = encodeURIComponent;

  return {
    me: () => req('GET', '/api/me'),
    schema: () => req('GET', '/api/schema'),
    overview: (filter) => req('GET', `/api/overview?${query(filter)}`),
    portfolio: () => req('GET', '/api/portfolio'),
    unit: (n) => req('GET', `/api/units/${enc(n)}/dossier`),
    related: (n) => req('GET', `/api/units/${enc(n)}/related`),
    place: (n) => req('GET', `/api/places/${enc(n)}`),
    list: (object, filter = {}) => req('GET', `/api/records/${object}?${query(filter)}`),
    create: (object, body) => req('POST', `/api/records/${object}`, body),
    update: (object, n, body) => req('PATCH', `/api/records/${object}/${enc(n)}`, body),
    archive: (object, n, version) => req('DELETE', `/api/records/${object}/${enc(n)}?${query({ version })}`),
    // an emptied input must reach the server as empty, else the stored draft value would be used
    preview: (n, filter) => req('GET', `/api/agreements/${enc(n)}/preview?${new URLSearchParams(filter)}`),
    restore: (object, n, version) => req('POST', `/api/records/${object}/${enc(n)}/restore`, { version }),
    saveStatement: (n, body) => req('POST', `/api/agreements/${enc(n)}/statements`, body),
    release: (n, body) => req('POST', `/api/statements/${enc(n)}/release`, body),
    cancel: (n, body) => req('POST', `/api/statements/${enc(n)}/cancel`, body),
    targets: (kind, q) => req('GET', `/api/link-targets?${query({ kind, q })}`),
    suggestions: () => req('GET', '/api/suggestions'),
    takeOver: (body) => req('POST', '/api/suggestions/take-over', body),
  };
})();
