'use strict';
/** „Anpassung erfassen“: what only a person can name, an agreement with the tenant or a modernisation. The result shows while typing. */
window.PropAdjustNew = (() => {
  const need = (field, message) => Object.assign(new Error(message), { field });
  const TYPES = [{ value: 'agreement', label: 'Vereinbarung mit dem Mieter' }, { value: 'modernization', label: 'Mieterhöhung nach Modernisierung' }];
  const KINDS = [{ value: 'cold_rent', label: 'Kaltmiete' }, { value: 'parking', label: 'Stellplatz' }, { value: 'flat_fee', label: 'Pauschale' }, { value: 'service_advance', label: 'Betriebskosten-Vorauszahlung' }, { value: 'heating_advance', label: 'Heizkosten-Vorauszahlung' }, { value: 'other', label: 'Zuschlag' }];
  const CHOOSE = { value: '', label: 'Bitte wählen' };
  const YES = [CHOOSE, { value: 'yes', label: 'Ja' }, { value: 'no', label: 'Nein' }];

  function body(form, values) {
    const F = PropLedgerFields;
    const out = { type: values.type, justification: F.text(form, 'justification') || undefined, document_ref: F.text(form, 'document') || undefined };
    if (values.type === 'agreement') return { ...out, term_kind: values.kind, new_cents: F.cents(form, 'amount'), effective_on: F.day(form, 'from') };
    return { ...out, cost_cents: F.cents(form, 'cost'), maintenance_cents: F.cents(form, 'maintenance'), funding_cents: F.cents(form, 'funding'), announced_properly: values.announced ? values.announced === 'yes' : undefined, announced_cents: F.cents(form, 'announced_amount'), index_exception: F.text(form, 'exception') || undefined };
  }

  async function open({ onOpen, app }) {
    const F = PropLedgerFields; const { esc, date, euro } = PropUI;
    const list = await PropApi.lists('agreements', { view: 'running' });
    const tenancies = [CHOOSE, ...list.items.map((r) => ({ value: r.number, label: [r.tenants, r.units_text, r.number].map(String).filter(Boolean).join(' · ') }))];
    const values = {}; let at = 0;
    const only = (type, html) => `<div class="ad-group" data-group="${type}">${html}</div>`;
    return BHModal.open({ title: 'Anpassung erfassen', submitLabel: 'Vorschlag anlegen',
      body: `${F.select('agreement', 'Mietverhältnis')}${F.select('type', 'Art')}
        ${only('agreement', `${F.select('kind', 'Welcher Betrag')}${F.input('amount', 'Neuer Betrag je Monat', { mode: 'decimal' })}${F.input('from', 'Gilt ab (Monatserster)', { hint: 'TT.MM.JJJJ' })}`)}
        ${only('modernization', `${F.input('cost', 'Kosten der Modernisierung', { mode: 'decimal' })}${F.input('maintenance', 'Davon ohnehin fällige Instandhaltung (freiwillig)', { mode: 'decimal' })}${F.input('funding', 'Zuschüsse (freiwillig)', { mode: 'decimal' })}
          ${F.select('announced', 'Ordnungsgemäß angekündigt')}${F.input('announced_amount', 'Angekündigte Erhöhung je Monat (freiwillig)', { mode: 'decimal' })}${F.input('exception', 'Bei Indexmiete: Ausnahmegrund (freiwillig)')}`)}
        ${F.input('justification', 'Begründung oder Maßnahme')}${F.input('document', 'Beleg als DMS-Nummer (freiwillig)', { hint: 'D000001' })}<p class="ld-effect" data-effect role="status" hidden></p>`,
      onOpen: (dialog) => {
        onOpen(dialog);
        const form = dialog.querySelector('form');
        const look = async () => {
          const mine = ++at;
          let text = '';
          try {
            const input = body(form, values);
            const ready = input.type === 'agreement' ? input.new_cents && input.effective_on : input.cost_cents;
            if (ready && values.agreement) {
              const c = await PropAdjustApi.calculate(values.agreement, input);
              text = c.blockers.length ? c.blockers.join(' ') : `${euro(c.old_cents)} → ${euro(c.new_cents)} ab ${date(c.effective_on)}. Anlegen verschickt nichts.`;
            }
          } catch (e) { text = e.message; }
          const line = dialog.querySelector('[data-effect]');
          if (line && mine === at) { line.textContent = text; line.hidden = !text; }
        };
        const groups = () => { dialog.querySelectorAll('[data-group]').forEach((g) => { g.hidden = g.dataset.group !== values.type; }); look(); };
        F.selects(dialog, values, { agreement: { label: 'Mietverhältnis', options: tenancies, searchable: true }, type: { label: 'Art', options: TYPES }, kind: { label: 'Welcher Betrag', options: KINDS }, announced: { label: 'Ordnungsgemäß angekündigt', options: YES } }, groups);
        form.addEventListener('input', look);
        groups();
      },
      onSubmit: async (form) => {
        if (!values.agreement) throw need('agreement', 'Mietverhältnis: bitte wählen');
        if (values.type === 'modernization' && !values.announced) throw need('announced', 'Ordnungsgemäß angekündigt: bitte wählen');
        const input = body(form, values);
        if (!input.justification) throw need('justification', `${esc('Begründung')}: fehlt`);
        if (input.type === 'agreement' && !input.new_cents) throw need('amount', 'Neuer Betrag: fehlt');
        const made = await PropAdjustApi.propose(values.agreement, input);
        Toast.show(`${made.number} angelegt`, 'success');
        await app.reload();
        // only after this dialog is closed the new adjustment is opened
        setTimeout(() => app.go(PropAdjustUI.href(made), true), 0);
      } });
  }

  return { open };
})();
