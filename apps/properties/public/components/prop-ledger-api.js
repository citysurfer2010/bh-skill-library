'use strict';
/** Calls and shared pieces of the tenant accounts: months, the balance in words, the "i" of a section, the inputs of the dialogs. Loaded first. */
window.PropLedgerApi = (() => {
  const enc = encodeURIComponent;
  const get = (url, filter) => PropApi.request('GET', `/api${url}${filter ? `?${PropApi.query(filter)}` : ''}`);
  const post = (url, body = {}) => PropApi.request('POST', `/api${url}`, body);
  return {
    list: (filter) => get('/ledger', filter),
    account: (ref, filter) => get(`/ledger/${enc(ref)}`, filter),
    run: (body) => post('/ledger/run', body),
    confirmNotice: (ref, confirm) => post(`/ledger/${ref}/confirm-notice`, confirm),
    fetch: () => post('/ledger/fetch'),
    settings: (ref, body) => post(`/ledger/${enc(ref)}/settings`, body),
    book: (ref, body) => post(`/ledger/${enc(ref)}/bookings`, body),
    cancelBooking: (ref, reason) => post(`/ledger-bookings/${enc(ref)}/cancel`, { reason }),
    payments: (filter) => get('/ledger-payments', filter),
    pay: (body) => post('/ledger-payments', body),
    assign: (ref, body) => post(`/ledger-payments/${enc(ref)}/assign`, body),
    release: (ref, body) => post(`/ledger-payments/${enc(ref)}/release`, body),
    cancelPayment: (ref, reason) => post(`/ledger-payments/${enc(ref)}/cancel`, { reason }),
  };
})();

window.PropLedgerUI = (() => {
  const month = (m) => (/^\d{4}-\d{2}/.test(m || '') ? `${m.slice(5, 7)}.${m.slice(0, 4)}` : '');
  /** "3.2026" → "2026-03"; '' stays ''; null = not a month */
  function parseMonth(text) {
    const s = String(text || '').trim();
    if (!s) return '';
    const m = /^(\d{1,2})[./-](\d{4})$/.exec(s);
    return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? `${m[2]}-${m[1].padStart(2, '0')}` : null;
  }
  /** Positive = the tenant owes. */
  const balance = (cents) => (cents > 0 ? `${PropUI.euro(cents)} offen` : cents < 0 ? `${PropUI.euro(-cents)} Guthaben` : 'ausgeglichen');
  const TONE = { Ausgeglichen: 'ok', Offen: '', Ratenplan: '', Rückstand: 'bad', Guthaben: 'ok', 'Noch nicht eingerichtet': 'warn' };
  const state = (label) => PropUI.badge(label, TONE[label]);
  const info = (text) => `<details class="ld-info"><summary aria-label="Erklärung" title="Erklärung"><span aria-hidden="true">i</span></summary><p>${PropUI.esc(text)}</p></details>`;
  const href = (ref, modal) => `/properties/ledger/${ref}${modal ? `?${new URLSearchParams(modal)}` : ''}`;
  const failed = (list) => (list || []).map((f) => PropUI.hint(`${f.account}: ${f.message}. Die Zahlungen dieses Kontos fehlen noch.`)).join('');
  const failedRuns = (list) => (list || []).map((f) => PropUI.hint(`${f.agreement}: Der Lauf ist gescheitert, nichts Neues ist gebucht. ${f.message}`, 'blocking')).join('');
  async function fetchPayments() {
    const out = await PropLedgerApi.fetch();
    if (out.fetch_failed.length) Toast.show(`${out.fetch_failed[0].account}: ${out.fetch_failed[0].message}`, 'error');
    else Toast.show(out.imported ? `${out.imported} neu, ${out.assigned} von selbst zugeordnet` : 'Keine neuen Zahlungen', 'success');
  }
  return { month, parseMonth, balance, state, info, href, failed, failedRuns, fetchPayments };
})();

/** Inputs of the ledger dialogs: text, amount, day (TT.MM.JJJJ), month (MM.JJJJ) and a dropdown, and reading them back. */
window.PropLedgerFields = (() => {
  const { esc, parseAmount, parseDate, date } = PropUI;
  const wrap = (name, label, inner, types = '') => `<div class="bh-field ld-field" data-field="${name}"${types ? ` data-for="${types}"` : ''}><span class="ld-label">${esc(label)}</span>${inner}</div>`;
  const input = (name, label, { value = '', types = '', mode = '', hint = '' } = {}) => wrap(name, label,
    `<input class="bh-input" name="${name}" value="${esc(value)}" aria-label="${esc(label)}" autocomplete="off"${mode ? ` inputmode="${mode}"` : ''}${hint ? ` placeholder="${esc(hint)}"` : ''}>`, types);
  const select = (name, label, types = '') => wrap(name, label, `<div data-select="${name}"></div>`, types);

  /** → { [name]: value }; the chosen value is kept in values. */
  function selects(dialog, values, defs, onChange) {
    for (const [name, { label, options, searchable = false }] of Object.entries(defs)) {
      const host = dialog.querySelector(`[data-select="${name}"]`);
      if (!host) continue;
      values[name] ??= options[0]?.value ?? '';
      const control = BHSelectCore.create(host, { label, value: values[name], options, searchable, onChange: (v) => { values[name] = v; control.update({ value: v }); onChange(name, v); } });
    }
  }

  const problem = (field, message) => Object.assign(new Error(message), { field });
  const text = (form, name) => form.querySelector(`[name="${name}"]`)?.value.trim() || '';
  function read(form, name, parse, message) {
    const value = parse(text(form, name));
    if (value === null) throw problem(name, message);
    return value === '' ? undefined : value;
  }
  const cents = (form, name) => read(form, name, parseAmount, 'Betrag wie 1.234,50');
  const day = (form, name) => read(form, name, parseDate, 'Datum wie TT.MM.JJJJ');
  const month = (form, name) => read(form, name, PropLedgerUI.parseMonth, 'Monat wie MM.JJJJ');

  return { input, select, selects, text, cents, day, month, date };
})();
