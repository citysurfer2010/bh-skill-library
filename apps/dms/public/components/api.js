'use strict';
/**
 * HTTP client for DMS. All paths prefixed with window.APP_BASE.
 * me() is cached for 60 s so the navbar is ready immediately on page changes.
 */
window.DmsApi = (() => {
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
      const raw = sessionStorage.getItem('dms-me');
      if (raw) {
        const c = JSON.parse(raw);
        if (c && c._cachedAt && Date.now() - c._cachedAt < 60000) {
          const { _cachedAt, ...user } = c;
          return user;
        }
      }
    } catch {/* cache miss */}
    const fresh = await req('GET', '/api/me');
    try { sessionStorage.setItem('dms-me', JSON.stringify({ ...fresh, _cachedAt: Date.now() })); } catch {}
    return fresh;
  }

  /** One file as raw body (the name URL-encoded in a header); the answer says whether it is new or a duplicate and whether the work is still going. */
  async function upload(file) {
    const r = await fetch(`${BASE}/api/documents/upload`, { method: 'POST', credentials: 'same-origin', headers: { 'x-file-name': encodeURIComponent(file.name || 'Foto'), 'content-type': 'application/octet-stream' }, body: file });
    const data = await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error((data && data.error) || `HTTP ${r.status}`), { status: r.status });
    return data;
  }

  const q = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined && v !== '')).toString();
  const enc = encodeURIComponent;
  return {
    me, req, upload,
    list: (o = {}) => req('GET', `/api/documents?${q(o)}`),
    get: (ref) => req('GET', `/api/documents/${enc(ref)}`),
    update: (ref, body) => req('PATCH', `/api/documents/${enc(ref)}`, body),
    file: (ref) => req('POST', `/api/documents/${enc(ref)}/file`),
    retry: (ref) => req('POST', `/api/documents/${enc(ref)}/retry`),
    newSenderContact: (ref) => req('POST', `/api/documents/${enc(ref)}/sender-contact`),
    addLink: (ref, body) => req('POST', `/api/documents/${enc(ref)}/links`, body),
    removeLink: (ref, kind, linkRef) => req('DELETE', `/api/documents/${enc(ref)}/links/${enc(kind)}/${enc(linkRef)}`),
    meta: () => req('GET', '/api/dms-meta'),
    properties: () => req('GET', '/api/properties'),
    contacts: () => req('GET', '/api/lookup/contacts'),
    contracts: () => req('GET', '/api/lookup/contracts'),
    units: () => req('GET', '/api/lookup/units'),
    watch: () => req('GET', '/api/watch'),
    setWatch: (body) => req('PUT', '/api/watch', body),
    run: () => req('POST', '/api/watch/run'),
  };
})();
