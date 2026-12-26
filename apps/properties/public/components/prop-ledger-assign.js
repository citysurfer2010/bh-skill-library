'use strict';
/** Another tenancy, or one booking split into parts: rent, note to the deposit, not rent. */
window.PropLedgerAssign = (() => {
  const { esc, euro, date, amount } = PropUI;
  const F = PropLedgerFields;

  async function open({ payment, done, onOpen }) {
    const { items } = await PropLedgerApi.list({ view: 'all' });
    const accounts = items.filter((r) => r.setup).map((r) => ({ value: r.agreement, label: `${r.tenants.join(', ') || r.agreement}, ${r.unit} (${r.agreement})` }));
    const parts = [];
    const values = {};
    let next = 0;
    const part = (i, rest) => `<fieldset class="ld-part" data-part="${i}"><legend>${i ? 'Weiterer Teil' : 'Zuordnung'}</legend>${F.select(`target${i}`, 'Wohin')}${F.select(`agreement${i}`, 'Mietverhältnis')}
      ${F.input(`amount${i}`, 'Betrag in Euro', { value: rest ? amount(rest) : '', mode: 'decimal' })}${F.input(`month${i}`, 'Für Monat (leer: älteste offene)', { hint: 'MM.JJJJ' })}${F.input(`reason${i}`, 'Grund')}
      ${i ? `<button type="button" class="bh-btn" data-remove="${i}">Diesen Teil entfernen</button>` : ''}</fieldset>`;

    function show(dialog, i) {
      const target = values[`target${i}`]; const box = dialog.querySelector(`[data-part="${i}"]`);
      const set = (name, hidden) => { box.querySelector(`[data-field="${name}${i}"]`).hidden = hidden; };
      set('agreement', target === 'not_rent'); set('month', target !== 'rent'); set('reason', target !== 'not_rent');
    }
    /** What is not spread over the parts yet; said as soon as there is more than one. */
    const remaining = (dialog) => payment.open_cents - parts.reduce((s, i) => s + (F.cents(dialog.querySelector('form'), `amount${i}`) || 0), 0);
    /** null while an amount cannot be read. */
    const readable = (dialog) => { try { return remaining(dialog); } catch { return null; } };
    function count(dialog) {
      const rest = readable(dialog); const line = dialog.querySelector('[data-rest]');
      if (rest === null) { line.hidden = false; line.textContent = 'Ein Betrag ist noch nicht lesbar, zum Beispiel 950,00.'; return; }
      line.hidden = parts.length < 2 && !rest;
      line.textContent = rest < 0 ? `${euro(-rest)} zu viel verteilt.` : `Noch zu verteilen: ${euro(rest)}`;
    }
    function add(dialog, rest) {
      const i = next++;
      parts.push(i);
      dialog.querySelector('[data-parts]').insertAdjacentHTML('beforeend', part(i, rest));
      F.selects(dialog, values, {
        [`target${i}`]: { label: 'Wohin', options: [{ value: 'rent', label: 'Miete und Forderungen' }, { value: 'deposit', label: 'Kaution (nur Vermerk)' }, { value: 'not_rent', label: 'Gehört nicht zur Miete' }] },
        [`agreement${i}`]: { label: 'Mietverhältnis', searchable: true, options: [{ value: '', label: 'Bitte wählen' }, ...accounts] },
      }, () => show(dialog, i));
      show(dialog, i);
      dialog.querySelector(`[data-remove="${i}"]`)?.addEventListener('click', () => {
        parts.splice(parts.indexOf(i), 1);
        dialog.querySelector(`[data-part="${i}"]`).remove();
        count(dialog);
      });
      count(dialog);
    }

    const way = payment.amount_cents > 0 ? 'von' : 'an';
    return BHModal.open({ title: 'Zahlung zuordnen', submitLabel: 'Zuordnen',
      body: `<p><strong>${esc(euro(payment.open_cents))}</strong> ${way} ${esc(payment.counterparty || 'unbekannt')} am ${esc(date(payment.booked_on))}<span class="pr-muted">${esc(payment.text || '')}</span></p>
        ${accounts.length ? '' : PropUI.hint('Noch kein Mieterkonto ist eingerichtet. Zuerst am Konto den Buchungsbeginn setzen.')}
        <div data-parts></div><p class="ld-rest" data-rest role="status" hidden></p><button type="button" class="bh-btn" data-add>Aufteilen: weiteren Teil</button>
        ${payment.source === 'bank' && payment.iban && payment.amount_cents > 0 ? `${F.select('remember', 'Diesen Zahler merken')}<p class="pr-muted">Gemerkte Zahler werden beim nächsten Mal von selbst zugeordnet.</p>` : ''}`,
      onOpen: (dialog) => {
        onOpen(dialog);
        F.selects(dialog, values, { remember: { label: 'Diesen Zahler merken', options: [{ value: 'yes', label: 'Ja' }, { value: 'no', label: 'Nein' }] } }, () => {});
        add(dialog, payment.open_cents);
        dialog.querySelector('[data-add]').addEventListener('click', () => add(dialog, Math.max(0, readable(dialog) || 0)));
        dialog.querySelector('form').addEventListener('input', () => count(dialog));
      },
      onSubmit: async (form) => {
        const body = parts.map((i) => {
          const target = values[`target${i}`];
          const amount_cents = F.cents(form, `amount${i}`);
          if (!amount_cents) throw Object.assign(new Error('Betrag: fehlt'), { field: `amount${i}` });
          if (target === 'not_rent') return { target, amount_cents, reason: F.text(form, `reason${i}`) };
          if (!values[`agreement${i}`]) throw Object.assign(new Error('Mietverhältnis wählen'), { field: `agreement${i}` });
          return { target, amount_cents, agreement: values[`agreement${i}`], month: target === 'rent' ? F.month(form, `month${i}`) : undefined };
        });
        await PropLedgerApi.assign(payment.payment, { parts: body, remember: values.remember !== 'no' });
        done(); Toast.show('Zugeordnet', 'success');
      } });
  }

  return { open };
})();
