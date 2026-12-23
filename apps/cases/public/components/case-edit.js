'use strict';
/**
 * A box of fields that is read first: "Bearbeiten" opens the fields, nothing is changed before "Speichern", "Abbrechen" drops it all.
 * bind(el, { title, info, specs(case, h) }, { run, current }, base) → { paint(case) }    base: { meta, me } for the specs (case-specs.js)
 * While something is not saved el carries data-unsaved; case-modal.js asks before it is lost.
 */
window.CaseEdit = (() => {
  const esc = (s) => CaseUI.esc(s);

  /** What a field says when it is only read; '' = nothing entered. */
  function shown(s) {
    if (s.shown !== undefined) return esc(s.shown);
    if (s.type === 'pick') return s.value === '' ? '' : esc(s.options.find((o) => o.value === s.value)?.label || s.value);
    if (s.type === 'contact') return !s.value ? '' : s.value.ref ? `<a href="/contacts/c/${esc(s.value.ref)}">${esc(s.value.label || s.value.ref)}</a>` : esc(s.value.label);
    if (s.type === 'check') return s.value ? 'Ja' : 'Nein';
    return esc(s.value || '');
  }

  function view(specs, o) {
    const full = specs.filter((s) => shown(s)); const empty = specs.filter((s) => !shown(s));
    return `<div class="cs-title-row">${CaseInfo.head(o.title, o.info)}<button type="button" class="bh-btn" data-edit-box>${CaseExtra.PENCIL}<span>Bearbeiten</span></button></div>
      ${full.length ? `<dl class="cs-facts">${full.map((s) => `<div class="${s.half && shown(s).length < 20 ? 'cs-half' : ''}" data-fact="${esc(s.key)}"><dt>${esc(s.label)}</dt><dd>${shown(s)}</dd></div>`).join('')}</dl>` : ''}
      ${empty.length ? `<p class="cs-muted">Noch leer: ${esc(empty.map((s) => s.label).join(', '))}</p>` : ''}`;
  }

  /** The case as it would be with the draft. */
  function applied(c, draft, me) {
    const next = { ...c, ...draft, fields: { ...c.fields, ...draft.fields } };
    if (draft.assignee_kind) { next.assignee_ref = draft.assignee_ref ?? (draft.assignee_kind === 'me' ? me.email : ''); next.assignee_label = draft.assignee_label ?? ''; }
    return next;
  }

  function bind(el, o, { run, current, alive }, base) {
    let draft = null; let html = null;
    el.classList.add('cs-box');
    const mark = (on) => { if (on) el.dataset.unsaved = '1'; else delete el.dataset.unsaved; };

    function read(c) {
      const next = view(o.specs(c, { ...base, save() {} }), o);
      if (next === html) return;
      el.innerHTML = html = next;
      el.querySelector('[data-edit-box]').addEventListener('click', edit);
    }
    function close() { draft = null; html = null; mark(false); read(current()); el.querySelector('[data-edit-box]').focus(); }

    function sync() {
      const c = current(); const other = draft.type && draft.type !== c.type;
      const h = { ...base, save(patch) { draft = { ...draft, ...patch, ...(patch.fields ? { fields: { ...draft.fields, ...patch.fields } } : {}) }; mark(true); if (alive()) sync(); },
        async addSubtype(type, label) {
          try {
            const made = await CasesApi.addSubtype(type, label); const list = base.meta.types.find((t) => t.key === type).subtypes;
            if (!list.some((s) => s.key === made.key)) list.push(made);
            if (draft) h.save({ subtype: made.key });
          } catch (e) { Toast.show(e.message, 'error'); }
        } };
      // the fields of another type are known once it is saved
      CaseFields.sync(el.querySelector('.cs-fields'), o.specs(applied(c, draft, base.me), h).filter((s) => !other || !s.key.startsWith('fields.')));
      el.querySelector('[data-type-hint]').hidden = !other;
    }

    function edit() {
      draft = {};
      el.innerHTML = `<h3>${o.title} bearbeiten</h3><form class="cs-stack" novalidate><div class="cs-fields"></div>
        <p class="cs-info-text" data-type-hint hidden>Die Felder der neuen Art erscheinen nach dem Speichern.</p>
        <div class="cs-actions cs-edit-actions"><button type="button" class="bh-btn" data-drop>Abbrechen</button><button type="submit" class="bh-btn bh-btn-primary">Speichern</button></div></form>`;
      const form = el.querySelector('form'); const submit = form.querySelector('[type=submit]');
      sync();
      form.querySelector('input:not([type=search]), textarea, button')?.focus();
      form.addEventListener('input', () => mark(true));
      form.querySelector('[data-drop]').addEventListener('click', close);
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        // leaving the field hands over what was typed
        document.activeElement?.blur();
        const bad = form.querySelector('[aria-invalid="true"]');
        if (bad) { bad.focus(); return; }
        if (!Object.keys(draft).length) { close(); return; }
        const patch = draft;
        if (patch.type && patch.type !== current().type) delete patch.fields;
        submit.disabled = true;
        const saved = await run(() => CaseActions.update(current(), patch));
        submit.disabled = false;
        if (saved && alive()) close();
      });
    }

    return { paint(c) { if (draft) sync(); else read(c); } };
  }

  return { bind };
})();
