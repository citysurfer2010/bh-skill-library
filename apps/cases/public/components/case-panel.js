'use strict';
/** The content of one case in its dialog (case-modal.js): a frame that stays, parts that are updated after every save (case-fields.js). */
window.CasePanel = (() => {
  const esc = (s) => CaseUI.esc(s);
  // first what it is about and what is to be done, then two columns: the facts on the right, everything else on the left
  const frame = () => `<div data-r="head" class="cs-stack"></div>
    <div data-r="about" class="cs-stack"></div>
    <div data-r="tasks" class="cs-stack"></div>
    <div data-r="notices" class="cs-stack"></div>
    <div class="cs-columns"><div class="cs-main"><div data-r="payment" class="cs-stack"></div>
      <div data-r="mails" class="cs-stack"></div>
      <div data-r="costs" class="cs-stack"></div>
      <div data-r="docs" class="cs-stack"></div>${CaseSections.frame()}</div>
    <div class="cs-side"><section class="cs-box cs-fields" data-fields="main"></section>
      <section class="cs-box cs-stack"><h3>Angaben</h3><div class="cs-fields" data-fields="details"></div></section></div></div>
    <div data-r="actions" class="cs-actions"></div>`;

  const head = (c) => `<div class="cs-headline"><span class="cs-muted">${esc(c.number)} · ${esc(c.type_label)}${c.private ? ' · Privat' : ''}</span>${CaseUI.dueBadge(c)}
      ${c.progress ? `<span class="cs-muted">${esc(CaseUI.progress(c))}</span>` : ''}</div>
    ${c.parent ? `<p class="cs-muted">Untervorgang von <a href="/cases/c/${esc(c.parent.number)}">${esc(c.parent.title)}</a></p>` : ''}
    ${c.close_reason ? `<p class="cs-muted">Grund: ${esc(c.close_reason)}</p>` : ''}`;

  const actions = (c) => `${c.phase === 'cancelled' ? '' : '<button type="button" class="bh-btn" data-cancel-case>Vorgang abbrechen</button>'}
    ${c.can_delete ? '<button type="button" class="bh-btn bh-btn-danger" data-delete-case>Löschen</button>' : ''}`;

  /** ctx: { meta, me, onChange(case), onGone() } */
  function bind(root, first, ctx) {
    let c = first; let queue = Promise.resolve();
    const token = {};
    root.caseBinding = token;
    /** false once the panel shows another case: then nothing of this one may be drawn any more */
    const alive = () => root.caseBinding === token && root.isConnected;
    root.innerHTML = frame();
    const region = (name) => root.querySelector(`[data-r="${name}"]`);

    /** Replace a computed block only when it changed, and keep the focus inside it. */
    function block(name, html, wire) {
      const el = region(name);
      if (el.caseHtml === html) return;
      const data = el.contains(document.activeElement) ? Object.entries(document.activeElement.dataset)[0] : null;
      el.innerHTML = el.caseHtml = html;
      wire?.(el);
      if (data) el.querySelector(`[data-${data[0].replace(/[A-Z]/g, (x) => `-${x.toLowerCase()}`)}="${CSS.escape(data[1])}"]`)?.focus();
    }

    /** One change after the other, so each one carries the latest version. → true when it was saved */
    const run = (work, message = 'Gespeichert', onError = (e) => Toast.show(e.message, 'error')) => {
      const done = queue.then(work).then((next) => {
        if (!next) { if (alive()) paint(); return false; }
        c = next; ctx.onChange(next);
        if (alive()) { paint(); if (message) Toast.show(message, 'success'); }
        return true;
      }).catch(async (e) => {
        onError(e);
        if (e.data?.code === 'version') c = await CasesApi.get(c.number);
        if (alive()) paint();
        return false;
      });
      queue = done;
      return done;
    };
    const save = (patch) => run(() => CaseActions.update(c, patch));
    let named = false;
    const askName = (kind) => BHModal.open({ title: 'Wer ist dran', body: '<div class="bh-field"><label class="bh-label" for="cs-who">Name</label><input id="cs-who" name="name" class="bh-input" required maxlength="100" autocomplete="off"></div>',
      onSubmit: (form) => { named = true; save(CaseUI.whoPatch(kind, form.elements.name.value)); },
      // left without a name: the choice shows again who it is
      onOpen: (d) => { named = false; d.addEventListener('close', () => { if (!named && alive()) paint(); }, { once: true }); } });

    const tools = { run, save, block, current: () => c, reload: () => CasesApi.get(c.number), alive };
    const payment = CasePayment.bind(region('payment'), tools);
    const about = CaseAbout.bind(region('about'), tools);
    const history = CaseHistory.bind(root, ctx, tools);
    const mails = CaseMail.bind(region('mails'), tools);
    function paint() {
      const addSubtype = (type, label) => run(async () => {
        const made = await CasesApi.addSubtype(type, label);
        const entry = ctx.meta.types.find((t) => t.key === type);
        if (!entry.subtypes.some((s) => s.key === made.key)) entry.subtypes.push(made);
        return CaseActions.update(c, { subtype: made.key });
      });
      const h = { meta: ctx.meta, me: ctx.me, save, askName, addSubtype };
      block('head', head(c));
      about.paint(c);
      CaseFields.sync(root.querySelector('[data-fields="main"]'), CaseSpecs.main(c, h));
      CaseFields.sync(root.querySelector('[data-fields="details"]'), CaseSpecs.details(c, h));
      CaseTasks.paint(c, tools, { payment });
      CaseExtra.paint(c, tools);
      CaseCosts.paint(c, tools);
      payment.paint(c);
      mails.paint(c);
      CaseDocs.paint(c, tools);
      CaseSections.paint(c, ctx, tools);
      history.paint(c);
      block('actions', actions(c), (el) => {
        el.querySelector('[data-cancel-case]')?.addEventListener('click', () => save({ status: 'cancelled' }));
        el.querySelector('[data-delete-case]')?.addEventListener('click', async () => { if (await CaseActions.remove(c)) ctx.onGone(); });
      });
    }
    CaseSections.bind(root, ctx, tools);
    paint();
    // from "Aktionen" or a link: straight to the payment or the mail of one action
    const wanted = new URLSearchParams(location.search);
    if (wanted.get('show') === 'payment') payment.open();
    const task = c.tasks.open.find((t) => t.kind === 'mail' && String(t.id) === wanted.get('task'));
    if (task) CaseTaskMail.open(c.number, task).then((next) => next && run(() => next, ''));
  }

  return { bind };
})();
