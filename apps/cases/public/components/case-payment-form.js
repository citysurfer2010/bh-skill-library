'use strict';
/** The form that prepares a payment; after "Zur Freigabe" it goes on to the QR code. */
window.CasePaymentForm = (() => {
  const esc = (s) => CaseUI.esc(s);
  const input = (name, label, value, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-p-${name}">${label}</label><input id="cs-p-${name}" name="${name}" class="bh-input" value="${esc(value || '')}" autocomplete="off" ${extra}></div>`;
  const slot = (name, label) => `<div class="bh-field"><span class="bh-label">${label}</span><div data-p="${name}"></div></div>`;

  function open(p, number, done) {
    const o = p.order;
    let payee = null; let reason = p.reason || 'other'; let from = o?.paid_from || ''; let cost = p.cost_id ? String(p.cost_id) : '';
    BHModal.open({ title: 'Zahlung vorbereiten', submitLabel: 'Zur Freigabe',
      body: `<div class="cs-stack" data-p="hints" aria-live="polite"></div>${slot('payee', 'Empfänger (Kontakt)')}${input('payee_name', 'Oder Name des Empfängers', p.payee_ref ? '' : o?.payee || p.prefill?.payee, 'maxlength="140"')}
        ${input('iban', 'IBAN (leer: aus dem Kontakt)', CaseUI.iban(o?.iban))}${input('bic', 'BIC (optional)', o?.bic)}
        ${input('amount', 'Betrag in Euro', CaseUI.amount(o?.amount_cents ?? p.prefill?.amount_cents), 'required inputmode="decimal"')}${input('reference', 'Verwendungszweck', o?.reference || p.reference, 'maxlength="140"')}
        ${input('due_on', 'Fällig am', CaseUI.date(o?.due_on), 'placeholder="TT.MM.JJJJ" inputmode="decimal"')}${slot('from', 'Zahlen von')}${slot('reason', 'Grund')}${p.costs.length ? slot('cost', 'Für Kostenzeile') : ''}`,
      onOpen: (d) => {
        let hints = null;
        const select = (name, value, label, options, set) => { const s = BHSelectCore.create(d.querySelector(`[data-p="${name}"]`), { value, label, options, onChange: (v) => { s.update({ value: v }); set(v); } }); return s; };
        const picker = CasePicker.mount(d.querySelector('[data-p="payee"]'), { kind: 'contact', label: 'Empfänger', value: p.payee_ref, currentLabel: p.payee_ref ? o?.payee : '', none: 'Kein Kontakt',
          onPick: (x) => { payee = x ? { ref: x.ref, label: x.label } : { label: '' }; const iban = d.querySelector('[name="iban"]'); if (x && !o) iban.value = ''; } });
        select('reason', reason, 'Grund', Object.entries(p.reasons).map(([value, label]) => ({ value, label })), (v) => { reason = v; hints(); });
        const account = select('from', from, 'Zahlen von', from ? [{ value: from, label: from }] : [{ value: '', label: 'Wird vorausgewählt' }], (v) => { from = v; });
        CasesApi.accounts().then((a) => account.update({ options: [...(o?.paid_from ? [] : [{ value: '', label: 'Wird vorausgewählt' }]), ...a.items.map((x) => ({ value: x, label: x }))] })).catch(() => {});
        hints = CasePaymentHints.bind(d, number, { reason: () => reason, existing: !!o,
          // a chosen contact brings name and IBAN itself; taking a booking over gives the contact up
          contact: () => (payee ? payee.ref : p.payee_ref), dropContact: () => { payee = { label: '' }; picker.set('', ''); }, done: (next) => { d.close(); done(next); } });
        if (p.costs.length) select('cost', cost, 'Für Kostenzeile', [{ value: '', label: 'Keine' }, ...p.costs.map((x) => ({ value: String(x.id), label: `${x.description} · ${CaseUI.euro(x.amount_cents)}` }))], (v) => {
          cost = v; const row = p.costs.find((x) => String(x.id) === v);
          if (row) d.querySelector('[name="amount"]').value = CaseUI.amount(row.amount_cents);
        });
      },
      onSubmit: async (f) => {
        const e = f.elements;
        const cents = CaseUI.parseAmount(e.amount.value); const due = CaseUI.parseDate(e.due_on.value);
        if (cents === null || cents === '') throw new Error('Betrag bitte wie 1.234,56');
        if (due === null) throw new Error('Datum bitte als TT.MM.JJJJ');
        const name = e.payee_name.value.trim();
        const who = payee?.ref ? payee : name ? { label: name } : payee;
        const send = async (extra) => {
          const next = await CasesApi.preparePayment(number, { ...body, ...extra });
          done(next);
          // straight on to the check and the QR code
          const made = next.all.find((x) => !x.linked);
          if (made && !made.order.qr_missing?.length) setTimeout(() => CasePaymentQr.open(CasePayment.one(next, made.order.id), number, done), 0);
        };
        const body = { ...(who ? { payee: who } : {}), ...(e.iban.value.trim() || !payee?.ref ? { iban: e.iban.value } : {}), bic: e.bic.value,
          amount_cents: cents, reference: e.reference.value, due_on: due, paid_from: from === (o?.paid_from || '') ? '' : from, reason, cost_id: cost };
        try { await send(); } catch (err) {
          if (err.data?.code !== 'extra_payment') throw err;
          return { next: { title: 'Weitere Zahlung', submitLabel: 'Ja, anlegen', body: `<p>${esc(err.message)}</p>`, onSubmit: () => send({ extra: true }) } };
        }
      } });
  }

  return { open };
})();
