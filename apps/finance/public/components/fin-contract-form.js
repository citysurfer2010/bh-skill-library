'use strict';
/**
 * One contract in the side panel (21.12.2026): partner from the contacts app, kind, amount and interval, dates and notice,
 * every field saves on leaving it; below the bookings assigned to it. FinContractForm.html(c, meta) · bind(panel, c, meta, onChange)
 */
window.FinContractForm = (() => {
  const { esc, euro, date, BASE } = Fin;
  const field = (c, key, label, type = 'text', wide = false) => `<div class="fin-pay-field${wide ? ' fin-ct-wide' : ''}"><label class="bh-label" for="fc-${key}">${esc(label)}</label>
    ${type === 'area' ? `<textarea id="fc-${key}" class="bh-input" data-key="${key}" rows="3">${esc(c[key] || '')}</textarea>`
    : `<input id="fc-${key}" class="bh-input" data-key="${key}" type="${type === 'money' ? 'text' : type}" value="${esc(type === 'money' ? (c.amount_cents != null ? (c.amount_cents / 100).toFixed(2).replace('.', ',') : '') : c[key] || '')}" autocomplete="off"${type === 'money' ? ' inputmode="decimal"' : ''}>`}</div>`;
  const pick = (id, label) => `<div class="fin-pay-field"><span class="bh-label">${esc(label)}</span><div id="${id}"></div></div>`;
  const CONTACTS = '/contacts/c/';

  function html(c, meta) {
    const cut = (s) => (s.length > 60 ? `${s.slice(0, 59)}…` : s);
    const what = (t) => (t.counterparty && t.counterparty !== c.partner_name ? t.counterparty : t.text || '');
    const tx = c.transactions.length ? `<ul class="fin-ct-tx">${c.transactions.map((t) => `<li><span class="fin-ct-tx-left"><a href="${BASE}/transactions/${t.id}">${esc(date(t.booked_on))}</a> <span class="fin-hint">${esc(cut(what(t)))}</span></span>
      <span class="fin-ct-tx-right">${Fin.amount(t.amount_cents)}<button type="button" class="bh-btn bh-btn-sm" data-untx="${t.id}" aria-label="Buchung vom ${esc(date(t.booked_on))} lösen">Lösen</button></span></li>`).join('')}</ul>`
      : '<p class="fin-hint">Noch keine Buchung zugeordnet. Zugeordnet wird, wenn Empfänger oder Text den Vertragspartner oder die Vertragsnummer nennen und der Betrag passt.</p>';
    const gaps = [!c.end_on && 'Laufzeit', !c.notice && 'Kündigungsfrist'].filter(Boolean);
    return `<div class="fin-ct-form">${c.status === 'active' && gaps.length ? `<p class="fin-hint fin-ct-missing">Fehlt: ${esc(gaps.join(', '))}</p>` : ''}
      <p class="fin-hint">${esc(c.number)} · ${esc(c.status_label)}${c.monthly_cents ? ` · ${esc(euro(c.monthly_cents))} im Monat` : ''}${c.paid_this_year_cents ? ` · ${new Date().getFullYear()} bezahlt ${esc(euro(c.paid_this_year_cents))}` : ''}</p>
      <div class="fin-ct-grid">${field(c, 'title', 'Bezeichnung', 'text', true)}${pick('fc-kind', 'Art')}${pick('fc-status', 'Stand')}
        <div class="fin-pay-field fin-ct-wide"><span class="bh-label">Vertragspartner</span><div id="fc-partner"></div>
          ${c.partner ? `<a class="fin-ct-link" href="${CONTACTS}${esc(c.partner)}">${esc(c.partner)} in den Kontakten öffnen</a>` : '<span class="fin-hint">Aus den Kontakten wählen; neue Partner dort anlegen.</span>'}</div>
        ${field(c, 'contract_no', 'Vertrags- / Versicherungsnummer')}${field(c, 'person', 'Für (Person)')}
        ${field(c, 'amount_cents', 'Beitrag in €', 'money')}${pick('fc-interval', 'Zahlweise')}
        ${field(c, 'start_on', 'Beginn', 'date')}${field(c, 'end_on', 'Ende / Ablauf', 'date')}
        ${field(c, 'notice', 'Kündigungsfrist')}${field(c, 'cancel_by', 'Kündigen bis', 'date')}
        ${field(c, 'account', 'Abbuchung von (Konto)')}${field(c, 'drive_url', 'Vertrag in Drive (Link)', 'url')}
        ${field(c, 'note', 'Notiz', 'area', true)}</div>
      <section class="fin-ct-section"><div class="fin-ct-head"><h3 class="app-list-title">Buchungen</h3><button type="button" class="bh-btn bh-btn-sm" data-assign>Neu zuordnen</button></div>${tx}</section>
    </div>`;
  }

  async function bind(panel, c, meta, onChange) {
    const save = async (body) => { try { const next = await Fin.api('PATCH', `/contracts/${c.number}`, body); Toast.success('Gespeichert'); onChange(next); } catch (e) { Toast.error(e.message); } };
    panel.querySelectorAll('[data-key]').forEach((el) => el.addEventListener('change', () => {
      if (el.dataset.key !== 'amount_cents') return save({ [el.dataset.key]: el.value });
      const v = el.value.replace(/\./g, '').replace(',', '.').trim();
      return save({ amount_cents: v ? Math.round(Number(v) * 100) : null });
    }));
    const opts = (o) => Object.entries(o).map(([value, label]) => ({ value, label }));
    BHSelectCore.create(panel.querySelector('#fc-kind'), { value: c.kind, label: 'Art', options: opts(meta.kinds), onChange: (v) => save({ kind: v }) });
    BHSelectCore.create(panel.querySelector('#fc-status'), { value: c.status, label: 'Stand', searchable: false, options: opts(meta.statuses), onChange: (v) => save({ status: v }) });
    BHSelectCore.create(panel.querySelector('#fc-interval'), { value: c.interval, label: 'Zahlweise', searchable: false, options: opts(meta.intervals), onChange: (v) => save({ interval: v }) });
    const partnerEl = panel.querySelector('#fc-partner');
    const sel = BHSelectCore.create(partnerEl, { value: c.partner, label: 'Vertragspartner', placeholder: c.partner_name || 'Kontakt wählen', options: c.partner ? [{ value: c.partner, label: c.partner_name, hint: c.partner }] : [], onChange: (v) => save({ partner: v }) });
    Fin.api('GET', '/contract-partners').then(({ items }) => sel.update({ options: items.map((x) => ({ value: x.number, label: x.name, hint: [x.number, x.city].filter(Boolean).join(' · ') })) }))
      .catch((e) => { partnerEl.insertAdjacentHTML('afterend', `<span class="fin-hint fin-pay-warn-text">${esc(e.message)}</span>`); });
    panel.querySelector('[data-assign]').addEventListener('click', async () => { try { const r = await Fin.api('POST', `/contracts/${c.number}/assign`); Toast.success(`${r.assigned} neu zugeordnet`); onChange(r.contract); } catch (e) { Toast.error(e.message); } });
    panel.querySelectorAll('[data-untx]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        await Fin.api('PUT', `/contract-transactions/${b.dataset.untx}`, { contract: null }); Toast.success('Buchung gelöst');
        onChange(await Fin.api('GET', `/contracts/${c.number}`));
      } catch (e) { b.disabled = false; Toast.error(e.message); }
    }));
  }

  return { html, bind };
})();
