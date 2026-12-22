'use strict';
/** A new case: title, type and who is enough; a type with its own title (yearly statements) needs only the year. */
window.CaseNew = (() => {
  function open({ meta, me, onDone }) {
    const types = meta.types.filter((t) => t.active);
    let type = types.find((t) => t.key === 'other') || types[0]; let who = 'me'; let unit = ''; let parent = null; let subtype = '';
    BHModal.open({ title: 'Neuer Vorgang', submitLabel: 'Anlegen', busyLabel: 'Legt an …', body: `
      <div class="bh-field"><span class="bh-label bh-label-required">Art</span><div data-new-type></div></div>
      <div class="bh-field" data-new-parent hidden><span class="bh-label bh-label-required"></span><div></div></div>
      <div class="bh-field" data-new-subtype hidden><span class="bh-label">Unterart</span><div></div></div>
      <div class="bh-field" data-new-topic hidden><label class="bh-label" for="cs-topic"></label><input id="cs-topic" name="topic" class="bh-input" maxlength="60" autocomplete="off"></div>
      <div class="bh-field"><label class="bh-label bh-label-required" for="cs-title">Titel</label><input id="cs-title" name="title" class="bh-input" required maxlength="200" autocomplete="off" autofocus></div>
      <div class="bh-field"><span class="bh-label bh-label-required">Wer ist dran</span><div data-new-who></div></div>
      <div class="bh-field" data-new-name hidden><label class="bh-label bh-label-required" for="cs-name">Name</label><input id="cs-name" name="name" class="bh-input" maxlength="100" autocomplete="off"></div>
      <label class="cs-check" data-new-template><input type="checkbox" name="checklist" checked> Schritte aus der Vorlage als Untervorgänge anlegen</label>
      <details class="cs-more"><summary>Mehr Angaben</summary>
        <div class="bh-field"><label class="bh-label" for="cs-due">Frist</label><input id="cs-due" name="due" class="bh-input" placeholder="TT.MM.JJJJ" inputmode="decimal" autocomplete="off"></div>
        <div class="bh-field"><span class="bh-label">Wohnung</span><div data-new-unit></div></div>
        <div class="bh-field"><label class="bh-label" for="cs-step">Nächster Schritt</label><input id="cs-step" name="step" class="bh-input" maxlength="500" autocomplete="off"></div>
      </details>`,
      onOpen: (d) => {
        const pick = (host, value, label, options, change) => {
          const s = BHSelectCore.create(host, { value, label, options, onChange: (v) => { s.update({ value: v }); change(v); } });
        };
        const adapt = () => {
          d.querySelector('[data-new-template]').hidden = !type.checklist.length;
          const rule = type.extra.parent; const above = d.querySelector('[data-new-parent]');
          above.hidden = !rule; parent = null; above.lastElementChild.innerHTML = '';
          if (rule) {
            const name = meta.types.find((t) => t.key === rule.type).label;
            above.firstElementChild.textContent = name;
            CasePicker.mount(above.lastElementChild.appendChild(document.createElement('div')), { kind: 'case', type: rule.type, label: name, placeholder: `${name} wählen`, onPick: (x) => { parent = x; } });
          }
          const sub = d.querySelector('[data-new-subtype]'); const subs = type.subtypes.filter((x) => !x.hidden);
          sub.hidden = !subs.length; subtype = ''; sub.lastElementChild.innerHTML = '';
          if (subs.length) pick(sub.lastElementChild.appendChild(document.createElement('div')), '', 'Unterart', [{ value: '', label: 'Keine Angabe' }, ...subs.map((x) => ({ value: x.key, label: x.label }))], (v) => { subtype = v; });
          d.querySelector('[data-new-topic]').hidden = !type.topic_label;
          d.querySelector('[for="cs-topic"]').textContent = type.topic_label;
          const title = d.querySelector('#cs-title');
          title.required = !type.title_template;
          title.placeholder = type.title_template ? type.title_template.replace('{topic}', 'Jahr') : '';
          d.querySelector('[for="cs-title"]').classList.toggle('bh-label-required', !type.title_template);
        };
        pick(d.querySelector('[data-new-type]'), type.key, 'Art', CaseUI.typeOptions(meta, types), (v) => { type = types.find((t) => t.key === v); adapt(); });
        pick(d.querySelector('[data-new-who]'), who, 'Wer ist dran', CaseUI.whoOptions(meta, me), (v) => { who = v; d.querySelector('[data-new-name]').hidden = !CaseUI.needsName(v); });
        adapt();
        CasePicker.mount(d.querySelector('[data-new-unit]'), { kind: 'unit', label: 'Wohnung', none: 'Keine', onPick: (x) => { unit = x ? { kind: 'unit', ref: x.ref, label: x.label } : ''; } });
      },
      onSubmit: async (form) => {
        const due = CaseUI.parseDate(form.elements.due.value);
        if (due === null) throw new Error('Frist bitte als TT.MM.JJJJ');
        if (type.extra.parent && !parent) throw new Error('Bitte den Hauptvorgang wählen');
        const create = (body) => (parent ? CasesApi.createSub(parent.ref, body) : CasesApi.create(body));
        const created = await create({ ...(subtype ? { subtype } : {}), title: form.elements.title.value, type: type.key, topic: type.topic_label ? form.elements.topic.value : '', ...CaseUI.whoPatch(who, form.elements.name.value),
          ...(due ? { due_on: due } : {}), next_step: form.elements.step.value, checklist: form.elements.checklist.checked, links: unit ? [unit] : [] });
        Toast.show(created.duplicate ? `${created.number} gibt es schon` : `${created.number} angelegt`, 'success');
        onDone(created);
      } });
  }

  return { open };
})();
