'use strict';
/**
 * One payment order in the side panel: QR code (GiroCode) for the banking app, the data to copy, every field
 * editable (saved on change), the original file or mail, and "Als bezahlt markieren" with the day.
 * A field change only redraws the top part (warning, QR, copy lines, title): focus and scroll stay where they are.
 */
window.FinPaymentDetail = (() => {
  const { esc, euro, date, BASE } = Fin;
  const LABEL = { payee: 'Empfänger', iban: 'IBAN', amount_cents: 'Betrag', due_on: 'Fällig am', reference: 'Verwendungszweck' };
  const FIELDS = [['payee', 'Empfänger', 'text'], ['iban', 'IBAN', 'text'], ['bic', 'BIC (falls nötig)', 'text'], ['amount', 'Betrag in €', 'text'],
    ['reference', 'Verwendungszweck', 'text'], ['invoice_no', 'Rechnungsnummer', 'text'], ['due_on', 'Fällig am', 'date'], ['invoice_on', 'Rechnungsdatum', 'date'],
    ['sender', 'Absender der Rechnung', 'text'], ['note', 'Notiz', 'text']];
  const key = (k) => (k === 'amount' ? 'amount_cents' : k);
  const ibanText = (v) => String(v || '').replace(/(.{4})/g, '$1 ').trim();
  const amountText = (c) => (c ? (c / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
  /** Today in local time (an ISO date in UTC is still yesterday in Berlin until 01:00). */
  const today = () => new Date().toLocaleDateString('sv-SE');
  function cents(v) {
    const s = String(v).replace(/[^\d,.-]/g, ''); if (!s) return null;
    const n = Number(/,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''));
    return Number.isFinite(n) ? Math.round(n * 100) : NaN;
  }
  const valueOf = (p, k) => (k === 'amount' ? amountText(p.amount_cents) : k === 'iban' ? ibanText(p.iban) : p[k] || '');
  const needsWork = (p) => p.status === 'open' && (p.qr_missing.length > 0 || p.uncertain.length > 0);
  const title = (p) => `${esc(p.payee || 'Rechnung')}${p.amount_cents ? ` · ${esc(euro(p.amount_cents))}` : ''}`;

  /** One box for everything still to check: what blocks the QR code, what was not read safely. */
  function warning(p) {
    if (!needsWork(p)) return '';
    const parts = [];
    if (p.qr_missing.length) parts.push(`Für den QR-Code fehlt noch: ${p.qr_missing.join(', ')}.`);
    const unsure = p.uncertain.filter((k) => !(k === 'iban' && p.qr_missing.includes('gültige IBAN')) && !(k === 'payee' && p.qr_missing.includes('Empfänger')) && !(k === 'amount_cents' && p.qr_missing.includes('Betrag')));
    if (unsure.length) parts.push(`Bitte prüfen: ${unsure.map((k) => LABEL[k] || k).join(', ')}.`);
    return `<div class="fin-pay-warn" role="status">${esc(parts.join(' '))} Die gelb markierten Felder stehen direkt darunter.</div>`;
  }

  function qrBlock(p) {
    if (p.qr_missing.length || p.status !== 'open') return ''; // a paid or cancelled order needs no code
    // a case payment is checked by a person in BH Vorgänge before there is a code
    if (p.source === 'case' && /^V\d+$/.test(p.source_ref)) return `<p><a class="bh-btn bh-btn-primary" href="/cases/c/${p.source_ref}">Im Vorgang prüfen und bezahlen</a></p>`;
    const copy = (label, value) => `<div class="fin-pay-copy"><span>${esc(label)}</span><strong>${esc(value)}</strong><button type="button" class="bh-btn bh-btn-sm" data-copy="${esc(value)}" aria-label="${esc(label)} kopieren">Kopieren</button></div>`;
    return `<figure class="fin-pay-qr"><img src="${BASE}/api/payments/${p.id}/qr.svg?v=${encodeURIComponent(p.updated_at)}" alt="QR-Code zum Bezahlen an ${esc(p.payee)} über ${esc(euro(p.amount_cents))}" width="220" height="220">
      <figcaption>Mit der Banking-App scannen (Foto-Überweisung, GiroCode). Die Zahlung wird danach im Konto erkannt.</figcaption></figure>
      <div class="fin-pay-copies">${copy('Empfänger', p.payee)}${copy('IBAN', ibanText(p.iban))}${copy('Betrag', amountText(p.amount_cents))}${p.remittance ? copy('Verwendungszweck', p.remittance) : ''}</div>`;
  }

  function sourceLine(p) {
    const file = p.has_file ? `<a href="${BASE}/api/payments/${p.id}/file" target="_blank" rel="noopener">${esc(p.source_title || 'Rechnung')} ansehen</a>` : '';
    const link = p.source_url ? `<a href="${esc(p.source_url)}" target="_blank" rel="noopener noreferrer">${p.source === 'drive' ? 'Datei in Drive öffnen' : 'E-Mail öffnen'}</a>` : '';
    const from = p.source === 'case' && /^V\d+$/.test(p.source_ref) ? `<a href="/cases/c/${p.source_ref}">Vorgang ${p.source_ref} öffnen</a>` : '';
    return file || link || from ? `<p class="fin-pay-source">${[file, link, from].filter(Boolean).join(' · ')}</p>` : '';
  }

  function statusBlock(p) {
    if (p.status === 'paid') {
      const from = p.tx_id && p.paid_from ? ` von ${esc(p.paid_from)}` : ''; // chosen account: in the Bezahlkonto field
      const proof = p.tx_id ? `<p class="fin-hint">Im Konto erkannt: <a href="${BASE}/transactions/${Number(p.tx_id)}">Buchung ansehen</a></p>` : '';
      return `<div class="fin-pay-state is-paid" role="status">Bezahlt am ${esc(date(p.paid_on))}${from}</div>${proof}<div class="fin-pay-actions"><button type="button" class="bh-btn" data-status="open">Wieder offen</button></div>`;
    }
    if (p.status === 'cancelled') return '<div class="fin-pay-state" role="status">Wird nicht bezahlt</div><div class="fin-pay-actions"><button type="button" class="bh-btn" data-status="open">Wieder offen</button></div>';
    const found = p.match_hint ? `<p class="fin-pay-warn" role="status">Passende Buchung gefunden vom ${esc(date(p.match_hint))}. Bitte prüfen und von Hand als bezahlt markieren.</p>` : '';
    return `${found}<p class="fin-hint">Sobald die Überweisung im Konto auftaucht, wird sie hier von selbst als bezahlt markiert.</p>
      <div class="fin-pay-paid"><label class="bh-label" for="fin-pay-on">Bezahlt am</label><input id="fin-pay-on" class="bh-input" type="date" value="${today()}">
      <button type="button" class="bh-btn bh-btn-primary" data-status="paid">Als bezahlt markieren</button></div>
      <div class="fin-pay-actions"><button type="button" class="bh-btn" data-status="cancelled">Nicht zahlen</button><button type="button" class="bh-btn" data-delete>Löschen</button></div>`;
  }

  function form(p) {
    return `<div class="fin-pay-form">${FIELDS.map(([k, label, type]) => {
      const unsure = p.uncertain.includes(key(k));
      return `<div class="fin-pay-field"><label class="bh-label" for="fin-pay-${k}">${esc(label)}${unsure ? ' <span class="fin-tag fin-tag-warn" data-unsure>prüfen</span>' : ''}</label>
      <input id="fin-pay-${k}" class="bh-input${unsure ? ' is-uncertain' : ''}" data-field="${k}" type="${type}" value="${esc(valueOf(p, k))}"${k === 'amount' ? ' inputmode="decimal"' : ''}${k === 'iban' ? ' autocomplete="off" spellcheck="false"' : ''}></div>`;
    }).join('')}</div>`;
  }

  const top = (p) => `${warning(p)}${qrBlock(p)}${sourceLine(p)}${p.unit_key ? `<p class="fin-hint">Immobilie: ${esc(p.unit_key)}</p>` : ''}`;
  // Bezahlkonto: always visible and saved at once, green when chosen (default: private main account, property account for a flat)
  const accountField = (p) => `<div class="fin-pay-field fin-pay-account${p.paid_from ? ' is-set' : ''}" data-account><span class="bh-label" id="fin-pay-from-l">Bezahlkonto</span><div id="fin-pay-from" aria-labelledby="fin-pay-from-l"></div></div>`;
  // Work first when something is missing: the fields come right under the warning, paying comes after.
  const body = (p, claimsFirst) => (claimsFirst && p.claims
    ? `${FinClaimBlock.html(p)}<div class="fin-pay-top" data-top>${top(p)}</div>${accountField(p)}${statusBlock(p)}${form(p)}` // opened from Krankenkasse: handing in comes first
    : `<div class="fin-pay-top" data-top>${top(p)}</div>${needsWork(p) ? `${form(p)}${accountField(p)}${statusBlock(p)}` : `${accountField(p)}${statusBlock(p)}`}${FinClaimBlock.html(p)}${needsWork(p) ? '' : form(p)}`);

  function bindCopies(panel) {
    panel.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(b.dataset.copy); Toast.success('Kopiert'); } catch { Toast.error('Kopieren ging nicht, bitte markieren'); }
    }));
  }

  let accountList = null;
  /** The bank accounts with their area (Privat, Immobilien, Treuhand), loaded once. */
  async function accounts() {
    if (!accountList) { const r = await Fin.api('GET', '/accounts'); accountList = r.accounts.map((a) => ({ name: a.name, scopeLabel: r.scopes[a.scope] || a.scope })); }
    return accountList;
  }

  /** p: the order; list: the orders of the visible list for prev/next; onChange reloads the list. */
  function open(p, { list = [], onChange, onClose, onOpen, claimsFirst = false }) {
    const i = list.findIndex((x) => x.id === p.id);
    const o = { title: title(p), body: body(p, claimsFirst), storageKey: 'finance-payment', onClose, position: i >= 0 ? `${i + 1} von ${list.length}` : '',
      prev: i > 0 ? () => onOpen(list[i - 1].id) : null, next: i >= 0 && i < list.length - 1 ? () => onOpen(list[i + 1].id) : null };
    if (BHSideDrawer.isOpen()) BHSideDrawer.update(o); else BHSideDrawer.open(o);
    const panel = document.querySelector('.bh-sd-panel');
    const pick = panel.querySelector('#fin-pay-from');
    if (pick) accounts().then((list) => (!list.length ? pick.closest('.fin-pay-field').remove() : BHSelectCore.create(pick, { label: 'Bezahlkonto', placeholder: 'Konto wählen', searchable: list.length > 8, value: p.paid_from || '',
      options: list.map((a) => ({ value: a.name, label: a.name, hint: a.scopeLabel })),
      onChange: async (v) => {
        try { Object.assign(p, await Fin.api('PATCH', `/payments/${p.id}`, { paid_from: v })); panel.querySelector('[data-account]').classList.toggle('is-set', !!v); Toast.success('Bezahlkonto gespeichert'); onChange(); } catch (e) { Toast.error(e.message); }
      } }))).catch(() => { pick.closest('.fin-pay-field').remove(); });
    const again = async (next) => { await onChange(); open(next, { list, onChange, onClose, onOpen, claimsFirst }); };
    panel.querySelectorAll('[data-field]').forEach((input) => input.addEventListener('change', async () => {
      const k = input.dataset.field; let v = input.value.trim();
      if (k === 'amount') { v = cents(v); if (Number.isNaN(v)) { Toast.error('Betrag bitte als Zahl, z. B. 49,90'); return; } }
      try {
        const next = await Fin.api('PATCH', `/payments/${p.id}`, { [key(k)]: v || (k === 'amount' ? null : '') });
        Object.assign(p, next);
        input.classList.remove('is-uncertain'); input.closest('.fin-pay-field').querySelector('[data-unsure]')?.remove();
        panel.querySelector('[data-top]').innerHTML = top(p); bindCopies(panel);
        panel.querySelector('#bh-sd-title').innerHTML = title(p);
        Toast.success('Gespeichert'); onChange();
      } catch (e) { Toast.error(e.message); }
    }));
    panel.querySelectorAll('[data-status]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const next = await Fin.api('POST', `/payments/${p.id}/status`, { status: b.dataset.status, on: panel.querySelector('#fin-pay-on')?.value });
        Toast.success(next.status === 'paid' ? `Als bezahlt markiert (${date(next.paid_on)})` : next.status === 'cancelled' ? 'Wird nicht bezahlt' : 'Wieder offen'); await again(next);
      } catch (e) { Toast.error(e.message); }
    }));
    const del = panel.querySelector('[data-delete]'); let reset = null;
    const calm = () => { clearTimeout(reset); delete del.dataset.sure; del.textContent = 'Löschen'; del.classList.remove('bh-btn-danger'); };
    del?.addEventListener('blur', calm);
    del?.addEventListener('click', async () => {
      if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Wirklich löschen?'; del.classList.add('bh-btn-danger'); reset = setTimeout(calm, 5000); return; }
      try { await Fin.api('DELETE', `/payments/${p.id}`); Toast.success('Gelöscht'); BHSideDrawer.close({ silent: true }); onClose(); await onChange(); } catch (e) { Toast.error(e.message); }
    });
    bindCopies(panel);
    FinClaimBlock.bind(panel, p, (next) => (next ? again(next) : onChange()));
  }

  return { open, cents, today };
})();
