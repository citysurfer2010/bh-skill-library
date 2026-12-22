'use strict';
/** Costs of a case: rows with sums, entry dialog, and the booking a person assigns. */
window.CaseCosts = (() => {
  const esc = (s) => CaseUI.esc(s);
  const BEARERS = [['', 'Keine Angabe'], ['owner', 'Eigentümer'], ['tenant', 'Mieter'], ['hoa', 'WEG'], ['insurance', 'Versicherung'], ['open', 'Offen']];
  const PAYERS = [['', 'Keine Angabe'], ['owner', 'Eigentümer'], ['tenant', 'Mieter'], ['hoa', 'WEG'], ['insurance', 'Versicherung'], ['other', 'Andere Person']];
  const ALLOCATE = [['open', 'Offen'], ['yes', 'Ja'], ['no', 'Nein']];
  const options = (list) => list.map(([value, label]) => ({ value, label }));

  const sumLine = (s, label) => `<div class="cs-sums" aria-label="${esc(label)}"><span class="cs-muted">${esc(label)}</span>${[['Gesamt', s.total], ['Bezahlt', s.paid], ['Offen', s.open], ['Erstattet', s.refunded], ['Nach Erstattung', s.total - s.refunded]]
    .map(([name, v]) => `<span><small>${name}</small><strong>${esc(CaseUI.euro(v))}</strong></span>`).join('')}</div>`;

  function row(r) {
    const facts = [r.invoice_no && `Rechnung ${r.invoice_no}`, CaseUI.date(r.invoice_on), r.issuer_label, r.bearer_label && `Kostenträger: ${r.bearer_label}`,
      r.paid_on ? `Bezahlt am ${CaseUI.date(r.paid_on)}${r.paid_by_label ? ` von ${r.paid_by_label}` : ''}` : 'Offen', r.account, r.allocate !== 'open' && `Umlegen: ${r.allocate === 'yes' ? 'Ja' : 'Nein'}`].filter(Boolean);
    return `<li class="cs-cost"><div class="cs-cost-head"><span>${esc(r.description)}</span><strong>${esc(CaseUI.euro(r.amount_cents))}</strong></div>
      <span class="cs-muted">${esc(facts.join(' · '))}${r.document_ref ? ` · <a href="/dms/d/${esc(r.document_ref)}">Beleg ${esc(r.document_ref)}</a>` : ''}</span>
      <div class="cs-actions"><button type="button" class="bh-btn" data-edit="${r.id}">Bearbeiten</button><button type="button" class="bh-btn" data-booking="${r.id}">${r.tx_id ? 'Buchung lösen' : 'Buchung zuordnen'}</button></div></li>`;
  }

  const html = (c) => `<section class="cs-box cs-stack"><div class="cs-title-row"><h3>Kosten</h3><button type="button" class="bh-btn" data-add>Kosten erfassen</button></div>
    ${c.costs.items.length || c.costs.with_below?.total ? sumLine(c.costs.sums, 'Dieser Vorgang') : '<p class="cs-muted">Noch keine.</p>'}
    ${c.costs.with_below ? sumLine(c.costs.with_below, 'Mit Untervorgängen') : ''}
    ${c.costs.items.length ? `<ul class="cs-list">${c.costs.items.map(row).join('')}</ul>` : ''}</section>`;

  const input = (name, label, value, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-k-${name}">${label}</label><input id="cs-k-${name}" name="${name}" class="bh-input" value="${esc(value || '')}" autocomplete="off" ${extra}></div>`;
  const slot = (name, label) => `<div class="bh-field"><span class="bh-label">${label}</span><div data-k="${name}"></div></div>`;

  function edit(c, r, run) {
    const v = { bearer: r?.bearer || '', paid_by: r?.paid_by || '', allocate: r?.allocate || 'open', account: r?.account || '' };
    let issuer = r?.issuer_ref ? { ref: r.issuer_ref, label: r.issuer_label } : null; let doc = r?.document_ref || '';
    BHModal.open({ title: r ? 'Kosten bearbeiten' : 'Kosten erfassen',
      body: `${input('description', 'Beschreibung', r?.description, 'required maxlength="200"')}${input('amount', 'Betrag brutto in Euro (Erstattung mit Minus)', CaseUI.amount(r?.amount_cents), 'required inputmode="text"')}
        ${input('invoice_no', 'Rechnungsnummer', r?.invoice_no)}${input('invoice_on', 'Rechnungsdatum', CaseUI.date(r?.invoice_on), 'placeholder="TT.MM.JJJJ" inputmode="decimal"')}
        ${slot('issuer', 'Rechnungssteller')}${slot('document', 'Beleg im DMS')}${slot('bearer', 'Kostenträger')}${slot('paid_by', 'Bezahlt von')}${input('paid_by_name', 'Name (andere Person)', r?.paid_by_name)}
        ${input('paid_on', 'Bezahlt am', CaseUI.date(r?.paid_on), 'placeholder="TT.MM.JJJJ" inputmode="decimal"')}${slot('account', 'Konto')}${slot('allocate', 'Auf Mieter umlegen')}
        ${r ? '<button type="button" class="bh-btn bh-btn-danger" data-remove>Kostenzeile entfernen</button>' : ''}`,
      onOpen: (d) => {
        const select = (name, list, label) => { const s = BHSelectCore.create(d.querySelector(`[data-k="${name}"]`), { value: v[name], label, options: list, onChange: (x) => { v[name] = x; s.update({ value: x }); } }); return s; };
        select('bearer', options(BEARERS), 'Kostenträger'); select('paid_by', options(PAYERS), 'Bezahlt von'); select('allocate', options(ALLOCATE), 'Auf Mieter umlegen');
        const account = select('account', [{ value: '', label: 'Keine Angabe' }, ...(v.account ? [{ value: v.account, label: v.account }] : [])], 'Konto');
        CasesApi.accounts().then((a) => account.update({ options: [{ value: '', label: 'Keine Angabe' }, ...a.items.map((x) => ({ value: x, label: x }))] })).catch(() => {});
        CasePicker.mount(d.querySelector('[data-k="issuer"]'), { kind: 'contact', label: 'Rechnungssteller', value: issuer?.ref, currentLabel: issuer?.label, none: 'Keine Angabe', onPick: (x) => { issuer = x ? { ref: x.ref, label: x.label } : null; } });
        CasePicker.mount(d.querySelector('[data-k="document"]'), { kind: 'document', label: 'Beleg', value: doc, none: 'Kein Beleg', onPick: (x) => { doc = x ? x.ref : ''; } });
        d.querySelector('[data-remove]')?.addEventListener('click', () => { d.close(); run(() => CasesApi.removeCost(c.number, r.id)); });
      },
      onSubmit: async (form) => {
        const f = form.elements;
        const cents = CaseUI.parseAmount(f.amount.value); const invoiceOn = CaseUI.parseDate(f.invoice_on.value); const paidOn = CaseUI.parseDate(f.paid_on.value);
        if (cents === null || cents === '') throw new Error('Betrag bitte wie 1.234,56');
        if (invoiceOn === null || paidOn === null) throw new Error('Datum bitte als TT.MM.JJJJ');
        const body = { description: f.description.value, amount_cents: cents, invoice_no: f.invoice_no.value, invoice_on: invoiceOn, issuer: issuer || '', document_ref: doc,
          paid_by_name: f.paid_by_name.value, paid_on: paidOn, ...v };
        if (!await run(() => (r ? CasesApi.changeCost(c.number, r.id, body) : CasesApi.addCost(c.number, body)))) throw new Error('Nicht gespeichert');
      } });
  }

  async function booking(c, r, run) {
    if (r.tx_id) { run(() => CasesApi.assignBooking(c.number, r.id, '')); return; }
    let items;
    try { items = (await CasesApi.bookings(c.number, r.id)).items; } catch (e) { Toast.show(e.message, 'error'); return; }
    if (!items.length) { Toast.show('Keine passende Buchung in BH Finanzen', 'info'); return; }
    BHModal.open({ title: 'Buchung zuordnen', submitLabel: 'Zuordnen',
      body: `<p class="cs-muted">${esc(r.description)}: ${esc(CaseUI.euro(r.amount_cents))}</p>${items.map((b, i) => `<label class="cs-check"><input type="radio" name="tx" value="${b.id}" ${i ? '' : 'checked'}>
        <span>${esc(CaseUI.date(b.booked_on))} · ${esc(CaseUI.euro(b.amount_cents))} · ${esc(b.counterparty || b.text)}<br><span class="cs-muted">${esc(b.account)} · frei ${esc(CaseUI.euro(b.free_cents))}</span></span></label>`).join('')}`,
      onSubmit: async (form) => { if (!await run(() => CasesApi.assignBooking(c.number, r.id, Number(form.elements.tx.value)))) throw new Error('Nicht zugeordnet'); } });
  }

  function paint(c, { block, run }) {
    const rowOf = (id) => c.costs.items.find((x) => String(x.id) === id);
    block('costs', html(c), (el) => {
      el.querySelector('[data-add]').addEventListener('click', () => edit(c, null, run));
      el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => edit(c, rowOf(b.dataset.edit), run)));
      el.querySelectorAll('[data-booking]').forEach((b) => b.addEventListener('click', () => booking(c, rowOf(b.dataset.booking), run)));
    });
  }

  return { paint };
})();
