'use strict';
/** Payment of a case: prepare → confirm → QR code to scan with the banking app → paid. No money is moved here. */
window.CasePayment = (() => {
  const esc = (s) => CaseUI.esc(s);
  const STATUS = { open: 'Offen', paid: 'Bezahlt', cancelled: 'Storniert' };

  const copy = (label, value, shown = value) => (value ? `<div class="cs-copy"><span><small class="cs-muted">${esc(label)}</small><span>${esc(shown)}</span></span><button type="button" class="bh-btn" data-copy="${esc(value)}" aria-label="${esc(`${label} kopieren`)}">Kopieren</button></div>` : '');

  function warnings(o) {
    const w = o.warnings || {};
    return [w.last_iban && `Die IBAN weicht von der zuletzt bei diesem Empfänger benutzten ab (${CaseUI.iban(w.last_iban)}). Bitte telefonisch bestätigen.`,
      w.same_as && `Gleiche IBAN und gleicher Betrag in den letzten 60 Tagen${w.same_as.paid_on ? `, bezahlt am ${CaseUI.date(w.same_as.paid_on)}` : ''}. Bitte nicht doppelt zahlen.`,
      o.qr_missing?.length && o.status === 'open' && `Für den QR-Code fehlt: ${o.qr_missing.join(', ')}.`].filter(Boolean)
      .map((t) => `<div class="cs-notice is-warn"><span>${esc(t)}</span></div>`).join('');
  }

  /** Everything the banking app asks for, each line to copy. */
  const details = (p) => { const o = p.order; return `<div class="cs-stack"><div data-account></div>${copy('Empfänger', o.payee)}${copy('IBAN', CaseUI.iban(o.iban))}${copy('BIC', o.bic)}${copy('Betrag', CaseUI.amount(o.amount_cents), CaseUI.euro(o.amount_cents))}${copy('Verwendungszweck', o.reference)}${copy('Rechnungsnummer', o.invoice_no)}
        <p class="cs-muted">${esc([p.reason_label, o.due_on && `Fällig am ${CaseUI.date(o.due_on)}`].filter(Boolean).join(' · '))}</p></div>`; };
  const wireCopy = (el) => el.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); navigator.clipboard.writeText(b.dataset.copy).then(() => Toast.show('Kopiert', 'success'), () => Toast.show('Kopieren geht hier nicht', 'error')); }));

  /** The state of one of several payments, with what all share. */
  const one = (p, id) => ({ ...p, ...p.all.find((x) => x.order.id === id) });

  function card(p, many, closed, main) {
    const o = p.order;
    const open = o.status === 'open';
    const state = !open ? `${STATUS[o.status]}${o.paid_on ? ` am ${CaseUI.date(o.paid_on)}` : ''}` : p.confirmed ? 'Freigegeben, noch nicht bezahlt' : 'Zur Freigabe';
    return `<section class="cs-box cs-stack" data-order="${o.id}"><div class="cs-title-row"><h3>${many ? esc(o.payee || 'Zahlung') : 'Zahlung'}</h3><span class="cs-due">${esc(state)}</span></div>${warnings(o)}
      ${open && o.match_hint ? `<div class="cs-notice"><span>Passende Buchung gefunden vom ${esc(CaseUI.date(o.match_hint))}. Bitte prüfen.</span></div>` : ''}
      ${open && !closed && !o.qr_missing?.length ? `<button type="button" class="bh-btn${main ? ' bh-btn-primary' : ''}" data-show-qr>${p.confirmed ? 'Zahlen: QR-Code zeigen' : 'Zahlen: prüfen und QR-Code'}</button>` : ''}
      ${details(p)}
      <div class="cs-actions">${open ? `<button type="button" class="bh-btn" data-cancel-payment>${p.linked ? 'Verknüpfung lösen' : 'Verwerfen'}</button>${p.linked ? '' : '<button type="button" class="bh-btn" data-prepare>Ändern</button>'}` : ''}
        ${open && p.confirmed ? '<button type="button" class="bh-btn" data-paid>Als bezahlt markieren</button>' : ''}</div></section>`;
  }

  /** Paying is what this case is about, or the first thing to do in it: then its button stands out. */
  const isMain = (c) => c.type === 'payment' || c.tasks.open[0]?.kind === 'payment';
  function html(p, closed, main) {
    if (!p.all.length) return `<section class="cs-box cs-stack"><div class="cs-title-row"><h3>Zahlung</h3><button type="button" class="bh-btn${main ? ' bh-btn-primary' : ''}" data-prepare>Zahlung vorbereiten</button></div></section>`;
    const more = !closed && p.all.every((x) => x.linked) ? '<div class="cs-actions"><button type="button" class="bh-btn" data-prepare>Weitere Zahlung</button></div>' : '';
    return p.all.map((x) => card(one(p, x.order.id), p.all.length > 1, closed, main)).join('') + more;
  }

  const input = (name, label, value, extra) => `<div class="bh-field"><label class="bh-label" for="cs-p-${name}">${label}</label><input id="cs-p-${name}" name="${name}" class="bh-input" value="${esc(value || '')}" autocomplete="off" ${extra}></div>`;

  function paid(p, number, done) {
    BHModal.open({ title: 'Als bezahlt markieren', submitLabel: 'Bezahlt',
      body: `<p>${esc(`${CaseUI.euro(p.order.amount_cents)} an ${p.order.payee}${p.order.paid_from ? `, von Konto ${p.order.paid_from}` : ''}`)}</p>` + input('on', 'Bezahlt am', CaseUI.date(CaseUI.today()), 'required data-kind="date"'),
      onSubmit: async (f) => {
        const on = CaseUI.parseDate(f.elements.on.value);
        if (!on) throw new Error('Datum bitte als TT.MM.JJJJ');
        done(await CasesApi.paymentStep(number, 'paid', { on, from: p.order.paid_from, finance_id: p.order.id }));
      } });
  }

  /** → { paint(case), open() } ; the block is loaded from BH Finanzen when the case (or its version) changes. */
  function bind(el, tools) {
    let seen = ''; let ticket = 0; let last = null; let loading = null;
    const done = (next) => { show(next); tools.run(() => tools.reload()); };
    function show(p) {
      if (!tools.alive()) return;
      last = p;
      el.innerHTML = html(p, ['done', 'cancelled'].includes(tools.current().phase), isMain(tools.current()));
      const number = tools.current().number;
      const step = async (work) => { try { done(await work()); } catch (e) { Toast.show(e.message, 'error'); load(); } };
      el.querySelectorAll('[data-prepare]').forEach((b) => b.addEventListener('click', () => CasePaymentForm.open(p.all.find((x) => !x.linked) ? one(p, p.all.find((x) => !x.linked).order.id) : { ...p, order: null, prefill: p.all.length ? {} : p.prefill }, number, done)));
      el.querySelectorAll('[data-order]').forEach((box) => {
        const x = one(p, Number(box.dataset.order)); const id = x.order.id;
        CasePayAccount.mount(box.querySelector('[data-account]'), x, number, done);
        box.querySelector('[data-show-qr]')?.addEventListener('click', () => CasePaymentQr.open(x, number, done));
        box.querySelector('[data-paid]')?.addEventListener('click', () => paid(x, number, done));
        box.querySelector('[data-cancel-payment]')?.addEventListener('click', () => CaseActions.ask({ title: x.linked ? 'Verknüpfung lösen' : 'Zahlung verwerfen', submitLabel: x.linked ? 'Ja, lösen' : 'Ja, verwerfen', danger: true,
          body: `<p>${x.linked ? 'Die Zahlung bleibt in BH Finanzen offen.' : 'Die vorbereitete Zahlung wird storniert.'}</p>`, onSubmit: () => true }).then((yes) => yes && step(() => CasesApi.paymentStep(number, 'cancel', { finance_id: id }))));
      });
      wireCopy(el);
      // "Zahlen" in the bar only when there is something to pay
      const jump = el.parentElement.querySelector('[data-pay]');
      if (jump) jump.hidden = !p.all.some((x) => x.order.status === 'open');
    }
    async function load() {
      const c = tools.current(); const mine = ++ticket;
      try { const p = await CasesApi.payment(c.number); if (mine === ticket) show(p); } catch (e) { if (mine === ticket) el.innerHTML = `<section class="cs-box cs-stack"><h3>Zahlung</h3><p class="cs-muted">${esc(e.message)}</p></section>`; }
    }
    return {
      paint(c) {
        // the section is also there without a payment: it offers to prepare one
        const key = `${c.number}:${isMain(c)}:${c.has_payment ? `${c.version}:${c.costs.items.length}` : ''}`;
        if (key === seen) return;
        seen = key;
        last = null;
        loading = load();
      },
      /** From the top bar: one open payment goes straight to the code, else to the block. */
      async open() {
        await loading;
        const open = last?.all.filter((x) => x.order.status === 'open') || [];
        if (open.length === 1 && !open[0].order.qr_missing?.length) CasePaymentQr.open(one(last, open[0].order.id), tools.current().number, done);
        else el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      },
    };
  }

  return { bind, one, details, warnings, wireCopy };
})();
