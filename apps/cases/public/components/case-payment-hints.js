'use strict';
/** In the payment form: payee and IBAN as in an earlier booking, and an open invoice of BH Finanzen to link instead. */
window.CasePaymentHints = (() => {
  const esc = (s) => CaseUI.esc(s);
  const line = (text, attr, label) => `<div class="cs-notice"><span>${esc(text)}</span><button type="button" class="bh-btn" ${attr}>${label}</button></div>`;

  /** ctx: { reason(), existing, done(payment) } → refresh() */
  function bind(dialog, number, ctx) {
    const box = dialog.querySelector('[data-p="hints"]');
    const field = (name) => dialog.querySelector(`[name="${name}"]`);
    let ticket = 0; let filled = null;
    const take = (s) => { if (ctx.contact()) ctx.dropContact(); field('payee_name').value = s.payee; field('iban').value = CaseUI.iban(s.iban); filled = s; };

    async function refresh() {
      const mine = ++ticket;
      const cents = CaseUI.parseAmount(field('amount').value);
      let data;
      try {
        data = await CasesApi.paymentSuggestions(number, { reason: ctx.reason(), payee: filled?.payee === field('payee_name').value ? '' : field('payee_name').value,
          iban: field('iban').value, amount_cents: cents || '' });
      } catch (e) { if (mine === ticket) box.innerHTML = `<p class="cs-muted">${esc(e.message)}</p>`; return; }
      if (mine !== ticket) return;
      // nothing typed yet: the newest booking is filled in, with where it comes from
      if (!ctx.existing && !ctx.contact() && data.payees[0] && !field('payee_name').value && !field('iban').value) take(data.payees[0]);
      const payees = data.payees.map((s, i) => {
        const used = field('iban').value.replace(/\s/g, '') === s.iban;
        const text = `${s.payee}, ${CaseUI.iban(s.iban)}: wie Buchung vom ${CaseUI.date(s.booked_on)}`;
        return used ? `<div class="cs-notice"><span>${esc(`Eingetragen ${text}. Bitte prüfen.`)}</span></div>` : line(text, `data-take="${i}"`, 'Übernehmen');
      });
      const open = ctx.existing ? [] : data.open.slice(0, data.open.some((x) => x.same) ? 3 : 2).map((x) => line(
        `${x.same ? 'Gleiche IBAN und gleicher Betrag schon offen' : 'Offene Zahlung'} in BH Finanzen: ${x.payee}, ${CaseUI.euro(x.amount_cents)}${x.reference ? `, ${x.reference}` : ''}`,
        `data-link="${x.id}"`, 'Verknüpfen'));
      box.innerHTML = [...payees, ...open].join('');
      box.querySelectorAll('[data-take]').forEach((b) => b.addEventListener('click', () => { take(data.payees[b.dataset.take]); refresh(); }));
      box.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', async () => {
        try { ctx.done(await CasesApi.linkPayment(number, { finance_id: Number(b.dataset.link), reason: ctx.reason() })); } catch (e) { Toast.show(e.message, 'error'); }
      }));
    }
    for (const name of ['payee_name', 'iban', 'amount']) field(name).addEventListener('change', refresh);
    refresh();
    return refresh;
  }

  return { bind };
})();
