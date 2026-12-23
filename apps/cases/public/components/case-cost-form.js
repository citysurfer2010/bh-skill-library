'use strict';
/** "Kosten erfassen": first the two things that are needed, then invoice, payment and who bears it, all optional.  CaseCostForm.open(case, row|null, run) */
window.CaseCostForm = (() => {
  const esc = (s) => CaseUI.esc(s);
  const BEARERS = [['', 'Noch offen'], ['owner', 'Eigentümer'], ['tenant', 'Mieter'], ['hoa', 'WEG'], ['insurance', 'Versicherung']];
  const PAYERS = [['', 'Keine Angabe'], ['owner', 'Eigentümer'], ['tenant', 'Mieter'], ['hoa', 'WEG'], ['insurance', 'Versicherung'], ['other', 'Andere Person']];
  const ALLOCATE = [['open', 'Noch offen'], ['yes', 'Ja'], ['no', 'Nein']];
  const options = (list) => list.map(([value, label]) => ({ value, label }));

  const input = (name, label, value, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-k-${name}">${label}</label><input id="cs-k-${name}" name="${name}" class="bh-input" value="${esc(value || '')}" autocomplete="off" ${extra}></div>`;
  const slot = (name, label, id = '') => `<div class="bh-field">${id ? `<label class="bh-label" for="${id}">${label}</label>` : `<span class="bh-label">${label}</span>`}<div data-k="${name}"></div></div>`;
  /** Two answers side by side. */
  const either = (name, label, list, value) => `<fieldset class="cs-either"><legend class="bh-label">${label}</legend>${list.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}" ${v === value ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>`;
  const headOf = (title, hint, state) => `<span class="cs-part-title"><strong>${title}</strong><span class="cs-muted">${hint}</span></span><span class="cs-optional">${state}</span>`;
  const part = (title, hint, body, open) => `<details class="cs-part" ${open ? 'open' : ''}><summary class="cs-part-head">${headOf(title, hint, 'Optional')}</summary><div class="cs-part-body">${body}</div></details>`;

  function body(r, wide) {
    const refund = (r?.amount_cents || 0) < 0;
    return `<section class="cs-part is-needed"><div class="cs-part-head">${headOf('Zweck und Betrag', 'Mehr brauchst du nicht', 'Pflicht')}</div><div class="cs-part-body">${input('description', 'Wofür?', r?.description, 'maxlength="200" aria-required="true" placeholder="Zum Beispiel: Rohr repariert, Anwalt Erstberatung"')}
        <div class="cs-pair">${input('amount', 'Betrag brutto', CaseUI.amount(Math.abs(r?.amount_cents || 0) || null), 'aria-required="true" data-kind="euro"')}${either('sign', 'Art', [['cost', 'Ausgabe'], ['refund', 'Erstattung']], refund ? 'refund' : 'cost')}</div></div></section>
      ${part('Rechnung', 'Von wem, Nummer, Datum und Beleg', `<div class="cs-pair">${slot('issuer', 'Rechnungssteller', 'cs-k-issuer')}${slot('document', 'Beleg im DMS', 'cs-k-document')}</div>
        <div class="cs-pair">${input('invoice_no', 'Rechnungsnummer', r?.invoice_no)}${input('invoice_on', 'Rechnungsdatum', CaseUI.date(r?.invoice_on), 'data-kind="date"')}</div>`, wide || r?.invoice_no || r?.invoice_on || r?.issuer_label || r?.document_ref)}
      ${part('Bezahlung', 'Schon bezahlt? Dann wann, von wem und von welchem Konto', `<div class="cs-pair">${either('paid', 'Schon bezahlt?', [['no', 'Nein, noch offen'], ['yes', 'Ja']], r?.paid_on ? 'yes' : 'no')}</div>
        <div class="cs-stack" data-paid-fields><div class="cs-pair">${input('paid_on', 'Bezahlt am', CaseUI.date(r?.paid_on), 'data-kind="date"')}${slot('account', 'Konto')}</div>
        <div class="cs-pair">${slot('paid_by', 'Bezahlt von')}${input('paid_by_name', 'Name der Person', r?.paid_by_name, 'maxlength="100"')}</div></div>`, wide || r?.paid_on)}
      ${part('Wer trägt die Kosten?', 'Kostenträger und Umlage auf den Mieter', `<p class="cs-info-text">Kostenträger ist, wer am Ende zahlen soll, auch wenn jemand anderes zuerst bezahlt. „Auf Mieter umlegen“ ist nur ein Merker und ändert keine Abrechnung.</p><div class="cs-pair">${slot('bearer', 'Kostenträger')}${slot('allocate', 'Auf Mieter umlegen')}</div>`, wide || r?.bearer)}
      ${r ? '<div class="cs-remove"><button type="button" class="bh-btn bh-btn-danger" data-remove>Kostenzeile entfernen</button><span data-sure hidden>Wirklich entfernen?</span><button type="button" class="bh-btn bh-btn-danger" data-sure data-yes hidden>Ja, entfernen</button><button type="button" class="bh-btn" data-sure data-no hidden>Behalten</button></div>' : ''}`;
  }

  function open(c, r, run) {
    // "Offen" as the bearer means the same as no answer
    const v = { bearer: r?.bearer === 'open' ? '' : r?.bearer || '', paid_by: r?.paid_by || '', allocate: r?.allocate || 'open', account: r?.account || '' };
    let issuer; let doc;
    BHModal.open({ title: r ? 'Kosten bearbeiten' : 'Kosten erfassen', busyLabel: 'Speichert …', body: `<p class="cs-muted">Hier hältst du Kosten nur fest, bezahlt wird nichts. Alles Optionale kannst du später ergänzen.</p>${body(r, matchMedia('(min-width: 721px)').matches)}`,
      onOpen: (d) => {
        d.classList.add('cs-wide', 'cs-cost-dialog');
        const f = d.querySelector('form').elements;
        const show = () => {
          d.querySelector('[data-paid-fields]').hidden = f.paid.value !== 'yes';
          f.paid_by_name.closest('.bh-field').hidden = v.paid_by !== 'other';
        };
        const select = (name, list, label) => { const s = BHSelectCore.create(d.querySelector(`[data-k="${name}"]`), { value: v[name], label, options: list, onChange: (x) => { v[name] = x; s.update({ value: x }); show(); } }); return s; };
        select('bearer', options(BEARERS), 'Kostenträger'); select('paid_by', options(PAYERS), 'Bezahlt von'); select('allocate', options(ALLOCATE), 'Auf Mieter umlegen');
        const account = select('account', [{ value: '', label: 'Keine Angabe' }, ...(v.account ? [{ value: v.account, label: v.account }] : [])], 'Konto');
        CasesApi.accounts().then((a) => account.update({ options: [{ value: '', label: 'Keine Angabe' }, ...a.items.map((x) => ({ value: x, label: x }))] })).catch(() => {});
        issuer = CaseFind.mount(d.querySelector('[data-k="issuer"]'), { id: 'cs-k-issuer', kind: 'contact', free: true, placeholder: 'Firma oder Person', value: r?.issuer_label || r?.issuer_ref ? { ref: r.issuer_ref, label: r.issuer_label } : null });
        doc = CaseFind.mount(d.querySelector('[data-k="document"]'), { id: 'cs-k-document', kind: 'document', placeholder: 'Titel oder Nummer', value: r?.document_ref ? { ref: r.document_ref } : null });
        d.querySelectorAll('[name="paid"]').forEach((x) => x.addEventListener('change', () => { show(); if (f.paid.value === 'yes') f.paid_on.focus(); }));
        show();
        const sure = (on) => { d.querySelector('[data-remove]').hidden = on; d.querySelectorAll('[data-sure]').forEach((x) => { x.hidden = !on; }); d.querySelector(on ? '[data-no]' : '[data-remove]').focus(); };
        d.querySelector('[data-remove]')?.addEventListener('click', () => sure(true));
        d.querySelector('[data-no]')?.addEventListener('click', () => sure(false));
        d.querySelector('[data-yes]')?.addEventListener('click', () => { d.close(); run(() => CasesApi.removeCost(c.number, r.id), 'Kostenzeile entfernt'); });
        requestAnimationFrame(() => f.description.focus());
      },
      onSubmit: async (form) => {
        const f = form.elements;
        /** Say it and show where. */
        const wrong = (field, message) => { const box = field.closest('details'); if (box) box.open = true; field.setAttribute('aria-invalid', 'true'); field.scrollIntoView({ block: 'center' }); return new Error(message); };
        form.querySelectorAll('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
        if (!f.description.value.trim()) throw wrong(f.description, 'Bitte angeben, wofür die Kosten sind.');
        const cents = CaseUI.parseAmount(f.amount.value);
        if (!cents) throw wrong(f.amount, 'Betrag bitte wie 1.234,56');
        const invoiceOn = CaseUI.parseDate(f.invoice_on.value);
        if (invoiceOn === null) throw wrong(f.invoice_on, 'Rechnungsdatum bitte als TT.MM.JJJJ');
        const paid = f.paid.value === 'yes'; const paidOn = paid ? CaseUI.parseDate(f.paid_on.value) : '';
        if (paid && !paidOn) throw wrong(f.paid_on, 'Bitte angeben, wann bezahlt wurde (TT.MM.JJJJ).');
        const from = await issuer.get(); const proof = await doc.get();
        const data = { description: f.description.value, amount_cents: f.sign.value === 'refund' || cents < 0 ? -Math.abs(cents) : cents, invoice_no: f.invoice_no.value, invoice_on: invoiceOn,
          issuer: from ? { ref: from.ref || '', label: from.label || from.name || '' } : '', document_ref: proof?.ref || '', bearer: v.bearer, allocate: v.allocate, paid_on: paidOn };
        if (paid) Object.assign(data, { account: v.account, paid_by: v.paid_by, paid_by_name: v.paid_by === 'other' ? f.paid_by_name.value : '' });
        // taken back: nothing of the payment stays; a row that was never paid keeps what others noted
        else if (r?.paid_on) Object.assign(data, { account: '', paid_by: '', paid_by_name: '' });
        await new Promise((ok, no) => { run(() => (r ? CasesApi.changeCost(c.number, r.id, data) : CasesApi.addCost(c.number, data)), 'Kosten gespeichert', no).then(ok); });
      } });
  }

  return { open };
})();
