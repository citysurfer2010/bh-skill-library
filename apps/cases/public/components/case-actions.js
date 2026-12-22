'use strict';
/** Changes that may need a question first: a reason to cancel or close early, open sub cases, which status of a phase. */
window.CaseActions = (() => {
  const esc = (s) => CaseUI.esc(s);
  /** A dialog as promise: the result of onSubmit, or null when the person leaves it. */
  function ask(options) {
    return new Promise((resolve) => {
      let result = null;
      BHModal.open({ ...options, onSubmit: async (form) => { result = await options.onSubmit(form); },
        onOpen: (d) => { d.addEventListener('close', () => resolve(result), { once: true }); options.onOpen?.(d); } });
    });
  }
  const askReason = (title, submitLabel, text = '') => ask({ title, submitLabel, danger: true,
    body: `${text ? `<p>${esc(text)}</p>` : ''}<div class="bh-field"><label class="bh-label bh-label-required" for="cs-reason">Grund</label><input id="cs-reason" name="reason" class="bh-input" required maxlength="500" autocomplete="off"></div>`,
    onSubmit: (form) => form.elements.reason.value.trim() });

  /** A phase with several statuses (dragging on the board): which one? → patch or null */
  async function phasePatch(type, phase, label) {
    const options = type.statuses.filter((s) => s.phase === phase).map((s) => ({ value: s.key, label: s.label }));
    if (options.length < 2) return { phase };
    let value = options[0].value;
    return ask({ title: `Status in „${label}“`, submitLabel: 'Übernehmen', body: '<div class="bh-field" data-phase-status></div>',
      onOpen: (d) => { const s = BHSelectCore.create(d.querySelector('[data-phase-status]'), { value, label: 'Status', options, onChange: (v) => { value = v; s.update({ value: v }); } }); },
      onSubmit: () => ({ status: value }) });
  }

  /** → the changed case, or null when the person said no. c needs number and version. */
  async function update(c, patch) {
    const body = { ...patch, version: c.version };
    if (body.status === 'cancelled') {
      body.close_reason = await askReason('Vorgang abbrechen', 'Vorgang abbrechen');
      if (!body.close_reason) return null;
    }
    for (;;) {
      try { return await CasesApi.update(c.number, body); } catch (e) {
        if (e.data?.code === 'open_children' && !body.close_children) {
          body.close_children = await ask({ title: 'Offene Untervorgänge', submitLabel: 'Ja, mitschließen', body: `<p>${esc(e.message)}</p>`, onSubmit: () => true });
          if (!body.close_children) return null;
        } else if (e.data?.code === 'open_independent' && !body.keep_open_children) {
          body.keep_open_children = await ask({ title: 'Offener Widerspruch', submitLabel: 'Ja, abschließen', body: `<p>${esc(e.message)}</p>`, onSubmit: () => true });
          if (!body.keep_open_children) return null;
        } else if (e.data?.code === 'open_payment' && !body.keep_open_payment) {
          body.keep_open_payment = await ask({ title: 'Offene Zahlung', submitLabel: 'Ja, abschließen', body: `<p>${esc(e.message)}</p>`, onSubmit: () => true });
          if (!body.keep_open_payment) return null;
        } else if (e.data?.code === 'confirm_reason' && !body.close_reason) {
          body.close_reason = await askReason('Trotzdem abschließen?', 'Abschließen', e.message);
          if (!body.close_reason) return null;
        } else throw e;
      }
    }
  }
  const remove = async (c) => !!(await ask({ title: 'Vorgang löschen', submitLabel: 'Ja, löschen', danger: true,
    body: `<p>${esc(c.number)} „${esc(c.title)}“ wird endgültig gelöscht.</p>`, onSubmit: async () => { await CasesApi.remove(c.number); return true; } }));

  return { ask, update, remove, phasePatch };
})();
