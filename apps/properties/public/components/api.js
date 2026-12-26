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
    request: req,
    query,
    me: () => req('GET', '/api/me'),
    schema: () => req('GET', '/api/schema'),
    lists: (name, filter = {}) => req('GET', `/api/lists/${name}?${query(filter)}`),
    dossier: (object, n) => req('GET', `/api/dossiers/${object}/${enc(n)}`),
    reverse: (n, body) => req('POST', `/api/movements/${enc(n)}/reverse`, body),
    portfolio: () => req('GET', '/api/portfolio'),
    related: (n) => req('GET', `/api/units/${enc(n)}/related`),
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
    get: (object, n) => req('GET', `/api/records/${object}/${enc(n)}`),
    decideRepairs: (n, body) => req('POST', `/api/agreements/${enc(n)}/repairs`, body),
    delivery: (n, body) => req('POST', `/api/statements/${enc(n)}/delivery`, body),
    confirmOrder: (n, body) => req('POST', `/api/standing-orders/${enc(n)}/confirm`, body),
    wegAccount: (unit, filter) => req('GET', `/api/units/${enc(unit)}/weg-account?${query(filter)}`),
    managementChange: (property, body) => req('POST', `/api/places/${enc(property)}/management-change`, body),
    reverseSettlement: (n, body) => req('POST', `/api/settlements/${enc(n)}/reverse`, body),
    suggestions: () => req('GET', '/api/suggestions'),
    rentSteps: (lead_days) => req('GET', `/api/rent-steps?${query({ lead_days })}`),
    rentConfirm: (body) => req('POST', '/api/rent-steps/confirm', body),
    rentSettings: () => req('GET', '/api/rent-steps/settings'),
    saveRentSettings: (body) => req('POST', '/api/rent-steps/settings', body),
    rentPreview: (key) => req('GET', `/api/rent-steps/preview?${query({ key })}`),
    takeOver: (body) => req('POST', '/api/suggestions/take-over', body),
  };
})();
