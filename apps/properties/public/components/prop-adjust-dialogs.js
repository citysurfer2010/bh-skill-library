'use strict';
/** The short dialogs of one adjustment. Each says before the click what it does. open(name, x, context) → handle of BHModal or null. */
window.PropAdjustDialogs = (() => {
  const need = (field, message) => Object.assign(new Error(message), { field });
  const CHOOSE = { value: '', label: 'Bitte wählen' };

  /** A dialog that shows the consequence of what is typed; effect(form) → text, may be async. */
  function ask({ title, lead = '', fields = '', submitLabel, danger = false, setup, effect, send }, { onOpen, changed }, done = 'Gespeichert') {
    const { esc } = PropUI;
    let at = 0;
    return BHModal.open({ title, submitLabel, danger, body: `${lead ? `<p>${esc(lead)}</p>` : ''}${fields}<p class="ld-effect" data-effect role="status" hidden></p>`,
      onOpen: (dialog) => {
        onOpen(dialog);
        const form = dialog.querySelector('form');
        const update = async () => {
          const mine = ++at;
          let text = '';
          try { text = effect ? await effect(form) : ''; } catch (e) { text = e.message; }
          const line = dialog.querySelector('[data-effect]');
          if (line && mine === at) { line.textContent = text; line.hidden = !text; }
        };
        setup?.(dialog, update);
        form.addEventListener('input', update);
        update();
      },
      onSubmit: async (form) => {
        const out = await send(form);
        await changed();
        Toast.show(done, 'success');
        for (const w of out?.warnings || []) Toast.show(w, 'error');
      } });
  }

  const dayField = (label, day) => PropLedgerFields.input('day', label, { value: PropUI.date(day || PropUI.today()), hint: 'TT.MM.JJJJ' });
  const dayOf = (form, label) => { const day = PropLedgerFields.day(form, 'day'); if (!day) throw need('day', `${label}: Datum wie TT.MM.JJJJ`); return day; };

  /** The deadlines a receipt on this day sets, in words. */
  async function received(x, day) {
    const { date } = PropUI;
    const o = await PropAdjustApi.outlook(x.number, day);
    if (o.blocked) return o.blocked;
    return [o.consent_until ? `Zustimmungsfrist bis ${date(o.consent_until)}, Klage möglich bis ${date(o.sue_until)}. Zustimmt der Mieter, gilt die neue Miete ab ${date(o.effective_on)}.` : x.needs_consent ? `Die neue Miete wird erst angelegt, wenn der Mieter zustimmt, und gilt dann ab ${date(o.effective_on)}.` : `Die neue Miete gilt ab ${date(o.effective_on)} und wird im Mietverhältnis angelegt.`, ...o.warnings].join(' ');
  }

  function receipt(x, context) {
    return ask({ title: 'Zugang eintragen', fields: dayField('Beim Mieter angekommen am'), submitLabel: 'Zugang eintragen',
      effect: (form) => received(x, dayOf(form, 'Zugegangen am')),
      send: (form) => PropAdjustApi.act(x.number, 'receipt', { version: x.version, received_on: dayOf(form, 'Zugegangen am') }) }, context, 'Zugang eingetragen');
  }

  function sent(x, context) {
    const hand = (form) => !!form.querySelector('[name="hand"]')?.checked;
    return ask({ title: 'Selbst verschickt', lead: 'Nur wenn das Schreiben ohne BH Versand zum Mieter ging.', submitLabel: 'Eintragen',
      fields: `${dayField('Übergeben oder verschickt am')}<label class="ad-check"><input type="checkbox" name="hand"> Persönlich übergeben: Zugang am selben Tag</label>`,
      effect: async (form) => {
        const old = x.shipment ? ` Die Sendung ${x.shipment} in BH Versand dann nicht mehr versenden.` : '';
        if (!hand(form)) return `Danach steht die Anpassung auf „Verschickt“.${old}`;
        return `${await received(x, dayOf(form, 'Zugegangen am'))}${old}`;
      },
      send: (form) => (hand(form) ? PropAdjustApi.act(x.number, 'receipt', { version: x.version, received_on: dayOf(form, 'Verschickt am') }) : PropAdjustApi.act(x.number, 'sent', { version: x.version, sent_on: dayOf(form, 'Verschickt am') })) }, context);
  }

  function consent(x, context) {
    const { date, euro, amount } = PropUI;
    const F = PropLedgerFields; const values = {};
    const part = (form) => { const c = F.cents(form, 'cents'); if (!c) throw need('cents', 'Zugestimmter Betrag: fehlt'); return c; };
    const effect = (form) => {
      if (!values.outcome) return '';
      const bar = `Die neue Miete wird ab ${date(x.effective_on)} angelegt:`;
      if (values.outcome === 'full') return `${bar} ${euro(x.new_cents)}.`;
      if (values.outcome === 'partial') return `${bar} ${euro(part(form))}.${x.sue_until ? ` Für den Rest ist eine Klage bis ${date(x.sue_until)} möglich.` : ''}`;
      return `Die Miete bleibt bei ${euro(x.old_cents)}.${x.sue_until ? ` Klage auf Zustimmung bis ${date(x.sue_until)} möglich.` : ''}`;
    };
    return ask({ title: 'Antwort des Mieters', submitLabel: 'Antwort eintragen', effect,
      fields: `${F.select('outcome', 'Der Mieter')}${F.input('cents', 'Zugestimmter Betrag (bei teilweise)', { value: amount(x.old_cents), mode: 'decimal' })}${dayField('Antwort vom')}`,
      setup: (dialog, update) => {
        const show = () => { dialog.querySelector('[data-field="cents"]').hidden = values.outcome !== 'partial'; update(); };
        F.selects(dialog, values, { outcome: { label: 'Der Mieter', options: [CHOOSE, { value: 'full', label: 'Stimmt ganz zu' }, { value: 'partial', label: 'Stimmt teilweise zu' }, { value: 'rejected', label: 'Lehnt ab' }] } }, show);
        show();
      },
      send: (form) => {
        if (!values.outcome) throw need('outcome', 'Der Mieter: bitte wählen');
        return PropAdjustApi.act(x.number, 'consent', { version: x.version, outcome: values.outcome, consent_on: dayOf(form, 'Antwort vom'), ...(values.outcome === 'partial' ? { consented_cents: part(form) } : {}) });
      } }, context);
  }

  function termination(x, context) {
    const { euro, date } = PropUI;
    const F = PropLedgerFields; const values = {};
    const effect = () => (!values.special ? '' : values.special === 'yes' ? `Die Erhöhung tritt nicht ein: die Miete bleibt bei ${euro(x.old_cents)}, der Vorgang wird verworfen.` : `Die Erhöhung auf ${euro(x.new_cents)} ab ${date(x.effective_on)} gilt weiter, bis das Mietverhältnis endet.`);
    return ask({ title: 'Kündigung des Mieters', lead: 'Kündigt der Mieter wegen der Erhöhung (Sonderkündigung, § 561 BGB), tritt sie nicht ein.', fields: F.select('special', 'War es diese Sonderkündigung?'), submitLabel: 'Antwort speichern', effect,
      setup: (dialog, update) => F.selects(dialog, values, { special: { label: 'War es diese Sonderkündigung?', options: [CHOOSE, { value: 'no', label: 'Nein, eine andere Kündigung' }, { value: 'yes', label: 'Ja, Sonderkündigung' }] } }, update),
      send: () => {
        if (!values.special) throw need('special', 'Sonderkündigung: bitte wählen');
        return PropAdjustApi.act(x.number, 'termination', { version: x.version, special: values.special === 'yes' });
      } }, context);
  }

  /** What happens to the letter and the tenant when it is discarded now. */
  function consequence(x) {
    if (x.stuck) return ` Ein Teil ist schon raus: die Mieter informieren und die Sendung ${x.shipment} in BH Versand nicht mehr versenden.`;
    if (x.status === 'checked' && x.shipment) return ` Die Sendung ${x.shipment} wird in BH Versand zurückgezogen.`;
    return x.sent_on ? ' Der Brief ist schon beim Mieter: den Mieter informieren.' : '';
  }

  function discard(x, context) {
    return ask({ title: 'Verwerfen', danger: true, fields: PropLedgerFields.input('reason', 'Grund'), submitLabel: 'Verwerfen',
      effect: () => `Die Anpassung zählt dann nicht mehr.${consequence(x)}${x.term ? ' Die angelegte neue Miete wird wieder entfernt.' : ''} Ein neuer Vorschlag ist jederzeit möglich.`,
      send: (form) => {
        const reason = PropLedgerFields.text(form, 'reason');
        if (!reason) throw need('reason', 'Grund: fehlt');
        return PropAdjustApi.act(x.number, 'discard', { version: x.version, reason });
      } }, context, 'Verworfen');
  }

  const plain = (x, context, { title, submitLabel, lead, what, done, body }) => ask({ title, submitLabel, lead, send: () => PropAdjustApi.act(x.number, what, { version: x.version, ...body }) }, context, done);

  const DIALOGS = {
    receipt, sent, consent, termination, discard,
    undo: (x, context) => plain(x, context, { title: 'Rückgängig machen', submitLabel: 'Rückgängig machen', what: 'undo', done: 'Rückgängig gemacht',
      lead: `Die angelegte neue Miete wird entfernt, die Miete bleibt bei ${PropUI.euro(x.old_cents)}. ${x.needs_consent ? 'Die Anpassung steht wieder auf „Zugegangen“.' : 'Die Anpassung wird verworfen.'} Ist schon ein Soll gebucht, geht es nicht mehr.` }),
    rest: (x, context) => plain(x, context, { title: 'Auf den Rest verzichten', submitLabel: 'Verzichten', what: 'rest-settled', done: 'Vermerkt',
      lead: `An die Klagefrist für die übrigen ${PropUI.euro(x.rest_open_cents)} im Monat wird nicht mehr erinnert. An der Miete ändert sich nichts. Der Verzicht lässt sich zurücknehmen.` }),
    'rest-reopen': (x, context) => plain(x, context, { title: 'Verzicht zurücknehmen', submitLabel: 'Zurücknehmen', what: 'rest-reopen', done: 'Wieder offen',
      lead: 'Der Rest ist danach wieder offen, an die Klagefrist wird wieder erinnert.' }),
  };

  function open(name, x, context) {
    const allowed = PropAdjustCase.actions(x).some((a) => a?.[0] === name) || PropAdjustCase.pencils(x).includes(name);
    const make = DIALOGS[name] || PropAdjustFix.DIALOGS[name];
    return allowed && make ? make(x, context) : null;
  }

  /** What the calculation needs at the tenancy and only a person knows. */
  function setting(data, context) {
    const F = PropLedgerFields; const s = data.setting;
    return ask({ title: 'Angaben zum Mietverhältnis', submitLabel: 'Speichern',
      fields: `${F.input('base', 'Indexmiete: Basismonat (freiwillig)', { value: PropLedgerUI.month(s.index_base_month), hint: 'MM.JJJJ' })}${F.input('agreed', 'Befristet: was Vertrag oder Vereinbarung zur Erhöhung erlauben (freiwillig)', { value: s.increase_agreed || '' })}`,
      effect: () => 'Danach rechnet die App mit diesen Angaben neu.',
      send: (form) => {
        const month = F.month(form, 'base');
        return PropAdjustApi.setting(data.agreement, { index_base_month: month || null, increase_agreed: F.text(form, 'agreed') });
      } }, context);
  }

  return { open, setting, ask, plain, received, dayField, dayOf };
})();
