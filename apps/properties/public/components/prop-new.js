'use strict';
/** A new agreement or a new account in one step. */
window.PropNew = (() => {
  const { esc } = PropUI;
  const money = [['cold', 'cold_rent', 'Kaltmiete'], ['service', 'service_advance', 'Betriebskosten-Vorauszahlung'], ['heating', 'heating_advance', 'Heizkosten-Vorauszahlung']];
  const pick = (name, label) => `<div class="bh-field" data-field="${name}"><span class="bh-label bh-label-required">${label}</span><div data-pick="${name}"></div></div>`;
  const fail = (e) => Toast.show(e.message, 'error');

  /** Tenant, unit, start and rent first; the rest is folded away. Without a unit it is chosen in the dialog. */
  function agreement(unit, onDone) {
    const picked = { contact_ref: '', contact_label: '', unit: unit?.number || '' };
    const read = (form) => {
      const at = (field, message) => Object.assign(new Error(message), { field });
      if (!picked.contact_ref) throw at('contact_ref', 'Mieter: bitte wählen');
      if (!picked.unit) throw at('unit', 'Einheit: bitte wählen');
      const start = PropUI.parseDate(form.elements.start_on.value);
      const terms = money.map(([n, kind, label]) => {
        const v = PropUI.parseAmount(form.elements[n].value);
        if (v === null) throw at(n, `${label}: bitte als Betrag`);
        return v === '' ? null : { kind, amount_cents: v, valid_from: start, reason: 'initial' };
      }).filter(Boolean);
      return { children: {
        agreement_unit: [{ unit: picked.unit }],
        agreement_party: [{ role: 'tenant_main', contact_ref: picked.contact_ref, contact_label: picked.contact_label }],
        term: terms,
      } };
    };
    const extra = {
      lead: `${pick('contact_ref', 'Mieter')}${pick('unit', 'Einheit')}`,
      html: money.map(([n, , label]) => `<label class="bh-field" data-field="${n}"><span class="bh-label">${label} monatlich</span><input class="bh-input" name="${n}" inputmode="decimal" placeholder="0,00" autocomplete="off"></label>`).join(''),
      mount: (dialog) => {
        PropFields.mount(dialog, 'contact_ref', { type: 'contact', label: 'Mieter' }, null, picked);
        PropFields.mount(dialog, 'unit', { type: 'ref', ref: 'unit', label: 'Einheit' }, null, picked, unit && { labels: { unit: unit.unit_no } });
      },
      read,
    };
    PropForm.open({ object: 'agreement', title: 'Neues Mietverhältnis', hide: ['terminated_on'], first: ['start_on', 'utility_arrangement', 'heating_arrangement'], extra, onDone }).catch(fail);
  }

  /** An account entered at a unit is assigned to it in the same step, else it would not show up there. */
  function account(unit, onDone) {
    let purpose = 'rent';
    const extra = {
      html: '<div class="bh-field" data-field="purpose"><span class="bh-label bh-label-required">Zweck an dieser Einheit</span><div data-purpose></div></div>',
      mount: (dialog, schema) => {
        const select = BHSelectCore.create(dialog.querySelector('[data-purpose]'), { value: purpose, label: 'Zweck', options: schema.masters.account_purposes.map((m) => ({ value: m.key, label: m.label })),
          onChange: (v) => { purpose = v; select.update({ value: v }); } });
      },
      read: () => ({ children: { account_assignment: [{ unit: unit.number, purpose }] } }),
    };
    PropForm.open({ object: 'bank_account', title: `Konto für ${esc(unit.unit_no)} anlegen`, extra, onDone }).catch(fail);
  }

  return { agreement, account };
})();
