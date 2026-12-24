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
    targets: (kind, q, type) => req('GET', `/api/link-targets?${query({ kind, q, type })}`),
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
    followup: (n, type) => req('POST', `${one(n)}/followups`, { type }),
    addSubtype: (type, label) => req('POST', `/api/case-types/${encodeURIComponent(type)}/subtypes`, { label }),
    accounts: () => req('GET', '/api/finance-accounts'),
    addCost: (n, body) => req('POST', `${one(n)}/costs`, body),
    changeCost: (n, id, body) => req('PATCH', `${one(n)}/costs/${id}`, body),
    removeCost: (n, id) => req('DELETE', `${one(n)}/costs/${id}`),
    bookings: (n, id) => req('GET', `${one(n)}/costs/${id}/bookings`),
    assignBooking: (n, id, txId) => req('PUT', `${one(n)}/costs/${id}/booking`, { tx_id: txId }),
    payment: (n) => req('GET', `${one(n)}/payment`),
    preparePayment: (n, body) => req('PUT', `${one(n)}/payment`, body),
    paymentStep: (n, step, body = {}) => req('POST', `${one(n)}/payment/${step}`, body),
    paymentSuggestions: (n, q) => req('GET', `${one(n)}/payment/suggestions?${query(q)}`),
    linkPayment: (n, body) => req('POST', `${one(n)}/payment/link`, body),
    paymentAccount: (n, name, id) => req('PUT', `${one(n)}/payment/account`, { paid_from: name, finance_id: id }),
    paymentQr: (n, id) => req('GET', `${one(n)}/payment/qr?${query({ finance_id: id })}`),
    contact: (ref) => req('GET', `/api/contacts/${encodeURIComponent(ref)}`),
    createContact: (body) => req('POST', '/api/contacts', body),
    subject: (n) => req('GET', `${one(n)}/subject`),
    letter: (n, body) => req('POST', `${one(n)}/letters`, body),
    mails: (n) => req('GET', `${one(n)}/mails`),
    decideMail: (n, id, accept) => req('POST', `${one(n)}/mails/${encodeURIComponent(id)}`, { accept }),
    decideProposal: (id, body) => req('POST', `/api/proposals/${id}`, body),
    actions: (filter) => req('GET', `/api/actions?${query(filter)}`),
    addTask: (n, body) => req('POST', `${one(n)}/tasks`, body),
    changeTask: (n, id, body) => req('PATCH', `${one(n)}/tasks/${id}`, body),
    skipTask: (n, body) => req('POST', `${one(n)}/tasks/skip`, body),
    taskMail: (n, id) => req('GET', `${one(n)}/tasks/${id}/mail`),
    sendTask: (n, id, body) => req('POST', `${one(n)}/tasks/${id}/send`, body),
    mailIntake: (on) => req('PUT', '/api/mail-intake', { on }),
  };
})();
