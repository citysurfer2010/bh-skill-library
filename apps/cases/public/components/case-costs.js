'use strict';
/** Costs of a case: rows with sums (entry: case-cost-form.js), and the booking a person assigns. */
window.CaseCosts = (() => {
  const esc = (s) => CaseUI.esc(s);
  const sumLine = (s, label) => `<div class="cs-sums" aria-label="${esc(label)}"><span class="cs-muted">${esc(label)}</span>${[['Gesamt', s.total], ['Bezahlt', s.paid], ['Offen', s.open], ['Erstattet', s.refunded], ['Nach Erstattung', s.total - s.refunded]]
    .map(([name, v]) => `<span><small>${name}</small><strong>${esc(CaseUI.euro(v))}</strong></span>`).join('')}</div>`;

  function row(r) {
    const facts = [r.invoice_no && `Rechnung ${r.invoice_no}`, CaseUI.date(r.invoice_on), r.issuer_label, r.bearer_label && `Kostenträger: ${r.bearer_label}`,
      r.paid_on ? `Bezahlt am ${CaseUI.date(r.paid_on)}${r.paid_by_label ? ` von ${r.paid_by_label}` : ''}` : 'Offen', r.account, r.allocate !== 'open' && `Umlegen: ${r.allocate === 'yes' ? 'Ja' : 'Nein'}`].filter(Boolean);
    return `<li class="cs-cost"><div class="cs-cost-head"><span>${esc(r.description)}</span><strong>${esc(CaseUI.euro(r.amount_cents))}</strong></div>
      <span class="cs-muted">${esc(facts.join(' · '))}${r.document_ref ? ` · <a href="/dms/d/${esc(r.document_ref)}">Beleg ${esc(r.document_ref)}</a>` : ''}</span>
      <div class="cs-actions"><button type="button" class="bh-btn cs-do" data-booking="${r.id}">${r.tx_id ? 'Buchung lösen' : 'Buchung zuordnen'}</button>${CaseExtra.pencil(`data-edit="${r.id}"`, `${r.description} bearbeiten`)}</div></li>`;
  }

  const html = (c) => `<section class="cs-box cs-stack"><div class="cs-title-row">${CaseInfo.head('Kosten', 'costs')}${CaseExtra.action('data-add', 'Kosten erfassen')}</div>
    ${c.costs.items.length || c.costs.with_below?.total ? sumLine(c.costs.sums, 'Dieser Vorgang') : '<p class="cs-muted">Noch keine.</p>'}
    ${c.costs.with_below ? sumLine(c.costs.with_below, 'Mit Untervorgängen') : ''}
    ${c.costs.items.length ? `<ul class="cs-list">${c.costs.items.map(row).join('')}</ul>` : ''}</section>`;

  async function booking(c, r, run) {
    if (r.tx_id) {
      if (await run(() => CasesApi.assignBooking(c.number, r.id, ''), '')) Toast.show('Buchung gelöst', 'success', { label: 'Rückgängig', onClick: () => run(() => CasesApi.assignBooking(c.number, r.id, r.tx_id)) });
      return;
    }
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
      el.querySelector('[data-add]').addEventListener('click', () => CaseCostForm.open(c, null, run));
      el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => CaseCostForm.open(c, rowOf(b.dataset.edit), run)));
      el.querySelectorAll('[data-booking]').forEach((b) => b.addEventListener('click', () => booking(c, rowOf(b.dataset.booking), run)));
    });
  }

  return { paint };
})();
