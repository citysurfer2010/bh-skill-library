'use strict';
/** HTTP client of BH Versand. All paths prefixed with window.APP_BASE; errors carry status and data (code). */
window.DispatchApi = (() => {
  const BASE = (typeof window !== 'undefined' && window.APP_BASE) || '';

  async function req(method, url, body) {
    const opts = { method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const r = await fetch(BASE + url, opts);
    const data = (r.headers.get('content-type') || '').includes('application/json') ? await r.json().catch(() => null) : null;
    if (!r.ok) throw Object.assign(new Error(data?.error || `HTTP ${r.status}`), { status: r.status, data });
    return data;
  }
  const one = (n) => `/api/shipments/${encodeURIComponent(n)}`;

  return {
    me: () => req('GET', '/api/me'),
    list: (view, q) => req('GET', `/api/shipments?${new URLSearchParams({ view, q: q || '' })}`),
    get: (n) => req('GET', one(n)),
    update: (n, body) => req('PATCH', one(n), body),
    discard: (n) => req('POST', `${one(n)}/discard`, {}),
    review: (n, version, reviewed) => req('POST', `${one(n)}/review`, { version, reviewed }),
    check: (n) => req('POST', `${one(n)}/check`, {}),
    balance: () => req('GET', '/api/balance'),
    preview: (numbers) => req('POST', '/api/preview', { numbers }),
    send: (items, channels) => req('POST', '/api/send', { items, channels }),
    delivery: (n, id, action, body) => req('POST', `${one(n)}/deliveries/${id}/${action}`, body || {}),
    archive: (n) => req('POST', `${one(n)}/archive`, {}),
    caseState: (n) => req('GET', `${one(n)}/case`),
    caseSent: (n) => req('POST', `${one(n)}/case/sent`, {}),
    run: (id) => req('GET', `/api/run?id=${encodeURIComponent(id)}`),
    contacts: (n) => req('GET', `${one(n)}/contacts`),
    letterOptions: () => req('GET', '/api/letter-options'),
    writeLetter: (body) => req('POST', '/api/letters', body),
    changeLetter: (n, body) => req('PATCH', `/api/letters/${encodeURIComponent(n)}`, body),
    refreshLetter: (n, version) => req('POST', `/api/letters/${encodeURIComponent(n)}/refresh`, { version }),
    assignments: () => req('GET', '/api/assignments'),
    credit: () => req('GET', '/api/credit'),
    tracking: () => req('POST', '/api/tracking', {}),
    fileUrl: (n, id) => `${BASE}${one(n)}/attachments/${id}/file`,
    settings: () => req('GET', '/api/settings'),
    saveSettings: (body) => req('PUT', '/api/settings', body),
  };
})();
