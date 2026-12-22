'use strict';
/** Amount and the account it is paid from, equally large; the account can be changed as long as the payment is open. */
window.CasePayAccount = (() => {
  const esc = (s) => CaseUI.esc(s);
  const ORIGIN = { unit: 'Mietkonto der Wohnung', payee: 'wie letzte Zahlung', default: 'Standardkonto', bank: 'laut Bankabgleich' };

  function html(o) {
    const open = o.status === 'open';
    const origin = [ORIGIN[o.paid_from_origin], o.paid_from_planned && `vorgesehen war ${o.paid_from_planned}`].filter(Boolean).join(', ');
    const bank = [o.paid_from_bank, CaseUI.iban(o.paid_from_iban)].filter(Boolean).join(' · ');
    const account = o.paid_from
      ? `<span><small>Zahlen von</small><strong>${esc(o.paid_from)}</strong>${bank ? `<small>${esc(bank)}</small>` : ''}${origin ? `<small>${esc(origin)}</small>` : ''}</span>${open ? '<button type="button" class="bh-btn" data-change-account>Ändern</button>' : ''}`
      : open ? '<span><small>Zahlen von</small><strong>Kein Konto gewählt</strong></span><button type="button" class="bh-btn bh-btn-primary" data-change-account>Konto wählen</button>' : '';
    return `<div class="cs-pay"><span><small>Betrag</small><strong>${esc(CaseUI.euro(o.amount_cents) || 'fehlt')}</strong></span></div>
      ${account ? `<div class="cs-pay${!o.paid_from && open ? ' is-warn' : ''}">${account}</div>` : ''}<div data-account-choice></div>`;
  }

  /** onChanged(payment) after the account was changed. */
  function mount(el, p, number, onChanged) {
    el.innerHTML = html(p.order);
    el.querySelector('[data-change-account]')?.addEventListener('click', async (event) => {
      const button = event.currentTarget; button.disabled = true;
      let names;
      try { names = (await CasesApi.accounts()).items; } catch (e) { button.disabled = false; Toast.show(e.message, 'error'); return; }
      const host = el.querySelector('[data-account-choice]');
      const select = BHSelectCore.create(host, { value: p.order.paid_from || '', label: 'Zahlen von', placeholder: 'Konto wählen', searchable: true,
        options: names.map((x) => ({ value: x, label: x })),
        onChange: async (name) => {
          select.update({ value: name });
          try {
            const next = await CasesApi.paymentAccount(number, name, p.order.id);
            if (el.isConnected) mount(el, CasePayment.one(next, p.order.id), number, onChanged);
            onChanged(next);
          } catch (e) { Toast.show(e.message, 'error'); }
        } });
      host.querySelector('button')?.focus();
    });
  }

  return { mount };
})();
