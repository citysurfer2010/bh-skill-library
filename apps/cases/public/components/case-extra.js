'use strict';
/** Top of the panel: jump to costs and payment, write, follow-up cases, and the hints and date suggestions of the type. */
window.CaseExtra = (() => {
  const esc = (s) => CaseUI.esc(s);

  function bar(c) {
    const sums = c.costs.with_below || c.costs.sums;
    const button = (attr, label) => `<button type="button" class="bh-btn" ${attr}>${esc(label)}</button>`;
    return [button('data-jump="costs"', sums.total ? `Kosten ${CaseUI.euro(sums.total)}` : 'Kosten'),
      c.has_payment ? button('data-pay hidden', 'Zahlen') : '', button('data-write', 'Schreiben'),
      // preparing a payment has one way: the block below
      ...c.followups.filter((f) => f.type !== 'payment').map((f) => button(`data-followup="${esc(f.type)}"`, f.label))].join('');
  }

  const notices = (c) => c.notices.map((n, i) => `<div class="cs-notice${n.tone === 'warn' ? ' is-warn' : ''}"><span>${esc(n.text)}</span>${n.apply ? `<button type="button" class="bh-btn" data-apply="${i}">Übernehmen</button>` : ''}</div>`).join('');

  function paint(c, { block, run, save }, { mails, payment }) {
    block('bar', bar(c), (el) => {
      el.querySelectorAll('[data-jump]').forEach((b) => b.addEventListener('click', () => el.parentElement.querySelector(`[data-r="${b.dataset.jump}"]`).scrollIntoView({ behavior: 'smooth', block: 'start' })));
      el.querySelector('[data-pay]')?.addEventListener('click', () => payment.open());
      el.querySelector('[data-write]').addEventListener('click', () => mails.write());
      el.querySelectorAll('[data-followup]').forEach((b) => b.addEventListener('click', () => run(async () => {
        const made = await CasesApi.followup(c.number, b.dataset.followup);
        Toast.show(made.duplicate ? `${made.number} gibt es schon` : `${made.number} angelegt`, 'success');
        history.pushState(null, '', `/cases/c/${made.number}`);
        dispatchEvent(new PopStateEvent('popstate'));
        return null;
      })));
    });
    block('notices', notices(c), (el) => el.querySelectorAll('[data-apply]').forEach((b) => b.addEventListener('click', () => {
      const { field, value } = c.notices[b.dataset.apply].apply;
      save({ fields: { [field]: value } });
    })));
  }

  return { paint };
})();
