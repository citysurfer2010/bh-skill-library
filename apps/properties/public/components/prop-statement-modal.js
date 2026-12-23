'use strict';
/**
 * One statement in the large dialog (BHRecordModal) as four steps, at its own address: /properties/statements/NK-0002, without a saved
 * statement /properties/statements/RA-0002/2025, the step in ?step=. A replaced or cancelled version is shown without steps.
 *   PropStatementModal.show(target, ctx) · .close()   target: { number } | { agreement, year }
 *   ctx: { close(), changed(), background(year), neighbors(info) → { position, prev, next }, nextOpen() → open() | null }
 */
window.PropStatementModal = (() => {
  const { esc } = PropUI;
  let shell = null; let m = null; let ctx = null;
  const attempt = async (work) => { try { await work(); } catch (e) { Toast.show(e.message, 'error'); } };
  const el = (sel) => shell.el.querySelector(sel);
  const asked = () => { const s = new URLSearchParams(location.search).get('step'); return PropSteps.KEYS.includes(s) ? s : null; };

  function drop() { m?.letter?.destroy(); m?.papers?.destroy(); }
  function close() {
    if (!shell) return;
    document.querySelectorAll('dialog.bh-modal[open]').forEach((d) => d.close()); // what was asked on top goes along
    drop(); shell.destroy(); shell = null; m = null;
  }

  /** The way back to a list or to the year of a discarded draft when there is nothing to show. */
  function message(html) {
    shell.head.innerHTML = '<h2 id="bh-rm-title">Nebenkostenabrechnung</h2>';
    shell.body.innerHTML = `<div class="pr-nk-work">${html}</div>`;
    shell.foot.innerHTML = '<span></span><button type="button" class="bh-btn" data-rm="close">Schließen</button>';
    shell.nav({});
  }

  /** The dialog shows this already: going back or forward only changes the step, nothing is loaded again. */
  const shows = (t) => !!m?.p && (t.number ? t.number === (m.viewing?.number || m.p.statement?.number) : t.agreement === m.agreement && String(t.year) === String(m.year));

  async function show(target, context) {
    ctx = context;
    if (shell && shows(target)) { m.step = asked(); render(); return; }
    if (!shell) {
      shell = BHRecordModal.open({ onClose: () => ctx.close(), onCopy: () => PropUI.copy(location.href, 'Link kopiert') });
      shell.el.addEventListener('click', onClick);
      shell.el.addEventListener('change', onChange);
      shell.el.addEventListener('submit', (e) => { e.preventDefault(); attempt(async () => { m.over = read(); await draw(); }); });
    }
    drop();
    const fromDispatch = new URLSearchParams(location.search).get('letter') === 'new';
    const mine = { ticket: 0, pinned: null, repairs: false, over: {}, choices: {}, correcting: false, chosen: new Set(), passed: new Set(), found: {}, step: asked(), fromDispatch, newLetter: fromDispatch, pending: '', ship: null, notice: '', p: null, status: null, viewing: null };
    m = mine;
    shell.body.innerHTML = PropLayout.FRAME(PropPreview.INPUTS);
    shell.foot.innerHTML = PropLayout.FOOT;
    PropLayout.divider(el('.pr-nk-doc'));
    shell.nav({});
    try {
      if (target.number) {
        const r = await PropApi.get('utility_statement', target.number);
        if (m !== mine) return;
        const year = r.period_to.slice(0, 4);
        if (r.archived) { await ctx.background(year); message(`<p class="pr-hint is-warning">${esc(`${r.number} wurde verworfen.`)} <a class="pr-link" href="${esc(PropPaths.statement(r.agreement, year))}">Abrechnung ${esc(year)} öffnen</a></p>`); return; }
        Object.assign(m, { agreement: r.agreement, year, period: { period_from: r.period_from, period_to: r.period_to }, repairs: !!r.repairs_only, pinned: r.number });
      } else Object.assign(m, { agreement: target.agreement, year: target.year, period: { year: target.year } });
      await ctx.background(m.year);
      if (m !== mine) return;
      m.inputs = PropPreview.inputs(shell.body, (name, value) => { m.choices[name] = value; attempt(async () => { m.over = read(); await draw(); }); });
      m.letter = PropLetter.panel({ hosts: { head: el('[data-doc-head]'), doc: el('[data-doc]') }, changed: () => changed(), redraw: () => { if (m === mine) render(); } });
      m.papers = PropReceipts.create(el('.pr-nk-doc'));
      PropItemEdit.wire(el('[data-result]'), deps); PropItemImport.wire(el('[data-result]'), deps);
      PropAttach.wire(el('[data-pane="attachments"]'), { list: () => m.status.attachments, save: (list) => m.letter.save(list), jump, redraw: () => render(),
        edit: (ref) => { const was = m.attachment; m.attachment = ref; render(); el(ref ? '[data-edit] input' : `.pr-att[data-ref="${was}"] [data-att="edit"]`)?.focus(); } });
      shell.body.querySelector('[data-only]').addEventListener('change', (e) => { Object.assign(m, { repairs: e.target.checked, over: {}, correcting: false, pinned: null }); m.chosen.clear(); draw({ fill: true }); });
      await draw({ fill: true });
    } catch (e) {
      if (m !== mine) return;
      if (e.status !== 404) console.error(e);
      message(e.status === 404 ? `<p class="pr-hint is-blocking">Diese Abrechnung gibt es nicht: ${esc(target.number || `${target.agreement}, ${target.year}`)}.</p>` : PropUI.hint(e.message, 'blocking'));
    }
  }

  const read = () => PropPreview.read(shell.body, m.choices);
  const query = () => ({ ...m.period, ...m.over, ...(m.repairs ? { repairs_only: 1 } : {}), ...(m.correcting ? { correct: 1 } : {}) });

  /** Computes (or reads) what the address stands for; the inputs are only filled on request, so typed text survives. */
  async function draw({ fill: filled = false } = {}) {
    const mine = m; const ticket = ++mine.ticket;
    const late = () => m !== mine || ticket !== mine.ticket;
    let p = await PropApi.preview(mine.agreement, query());
    let viewing = null;
    const latest = p.versions[0];
    if (mine.pinned && !mine.correcting && latest && latest.number !== mine.pinned) {
      viewing = { number: mine.pinned, latest, newest: p.versions.find((v) => v.status === 'released') };
      p = await PropApi.preview(mine.agreement, { statement: mine.pinned });
    }
    const counts = !p.cancelled && p.statement; // a saved draft can be looked at before anything is released
    const status = counts ? await PropLetter.status(p.statement.number) : null;
    const pending = mine.fromDispatch && mine.newLetter && status ? await PropApprove.waiting(status.shipment) : '';
    if (late()) return;
    Object.assign(mine, { p, viewing, status, pending });
    if (!viewing && !mine.correcting) mine.pinned = p.statement?.number || null;
    mine.choices = mine.inputs(p, filled);
    shell.nav(ctx.neighbors({ agreement: mine.agreement, year: mine.year, number: viewing?.number || p.statement?.number || p.corrects }));
    render();
    PropStatementShip.follow(link(mine));
    mine.loading = receipts(mine);
  }

  const span = (p) => `period_from=${p.period_from}&period_to=${p.period_to}`;
  /** The receipts follow beside the calculation; without them the calculation stands as it is. */
  async function receipts(mine) {
    const at = `/api/agreements/${encodeURIComponent(mine.agreement)}`;
    try {
      const found = await PropLetter.call('GET', `${at}/receipts?${span(mine.p)}`);
      if (m !== mine) return;
      mine.receipts = found;
      mine.papers.set(found.receipts, (ref) => `${window.APP_BASE || ''}${at}/receipt.pdf?${span(mine.p)}&document=${ref}`);
      render();
      PropItemImport.auto(deps);
    } catch (e) { if (m === mine) Toast.show(`Belege: ${e.message}`, 'error'); }
  }

  /** What PropStatementShip needs of this dialog; it stops as soon as another statement is shown. */
  const link = (mine) => ({ state: mine, here: () => m === mine, render, changed, listChanged: () => ctx.changed() });
  /** What the view and the buttons need; m is read anew each time, another statement may be shown by then. */
  const deps = { get m() { return m; }, get shell() { return shell; }, get ctx() { return ctx; }, el, render: () => render(), draw: (o) => draw(o), goStep: (s) => goStep(s),
    changed: () => changed(), anew: () => anew(), restart: () => restart(), showDoc: (on) => showDoc(on), read: () => read(), query: () => query(), link: () => link(m) };
  const render = () => PropStatementView.render(deps);

  const showDoc = (on) => el('.pr-nk').classList.toggle('is-doc', on);
  /** To the first page of an enclosure in the letter. */
  function jump(i) {
    const page = PropStatementView.pageOf(m, i);
    if (!page) return;
    m.shown = PropStatementView.counted(m)[i].document_ref; render();
    showDoc(true);
    m.letter.page(page);
  }

  function goStep(step) {
    if (step === m.step) return;
    if (['check', 'attachments'].includes(m.step) && step !== 'check') m.passed.add(m.step);
    history.pushState({ ...history.state, inner: (history.state?.inner || 0) + 1 }, '', PropStatementView.address(m, step));
    m.step = step; showDoc(false); render();
    el('.pr-nk-work').scrollTop = 0;
    el('[data-title]').focus({ preventScroll: true });
  }

  /** After something was done: computed anew, and the list behind the dialog follows. */
  async function changed({ fill: filled = false } = {}) { await draw({ fill: filled }); await ctx.changed(); }
  const anew = async () => { Object.assign(m, { over: {}, correcting: false, pinned: null, encKey: '' }); m.letter.forget(); await changed({ fill: true }); };
  const restart = async () => { Object.assign(m, { step: null, newLetter: false, notice: '' }); m.passed.clear(); await anew(); };

  function onClick(e) {
    if (!m?.p) return;
    const on = (sel) => e.target.closest(sel);
    const step = on('[data-step]');
    if (step) { if (!step.disabled) goStep(step.dataset.step); return; }
    if (on('[data-back]')) { goStep(PropSteps.KEYS[PropSteps.KEYS.indexOf(m.step) - 1]); return; }
    if (on('[data-doc-open]') || on('[data-doc-close]')) { showDoc(!!on('[data-doc-open]')); return; }
    if (on('[data-tab]')) { el('[data-doc-note]').hidden = true; return; }
    if (on('[data-open-receipt]')) { if (m.papers.open(on('[data-open-receipt]').dataset.openReceipt)) showDoc(true); return; }
    if (on('[data-show]')) { attempt(() => PropStatementActions.find(deps, on('[data-show]').dataset)); return; }
    if (on('[data-decide]')) { attempt(() => PropStatementActions.decide(deps, on('[data-decide]').dataset.decide)); return; }
    if (on('[data-act="delivery"]')) { PropDelivery.run(m.p, () => changed()); return; }
    if (on('[data-doc-mode]')) { m.newLetter = on('[data-doc-mode]').dataset.docMode === 'draft'; render(); return; }
    const go = on('[data-go]');
    if (!go || go.disabled) return;
    // from the menu: it closes, the focus stays on it, so a question on top gives the focus back into the dialog
    if (on('.pr-nk-item')) { el('.pr-nk-menu').open = false; el('.pr-nk-menu > summary').focus(); }
    if (['ship', 'handover'].includes(go.dataset.go)) go.disabled = true;
    attempt(async () => { try { await PropStatementActions.run(go.dataset.go, deps); } catch (x) { el('[data-main]').prHtml = null; render(); throw x; } });
  }

  function onChange(e) {
    const c = e.target.closest('[data-cost]');
    if (!c) return;
    m.chosen[c.checked ? 'add' : 'delete'](c.dataset.cost);
    shell.el.querySelectorAll('[data-decide]').forEach((b) => { b.disabled = !m.chosen.size; });
  }

  /** The page behind changed the data (e.g. after a reload of the list): compute anew with what is typed. */
  const refresh = () => (m?.p ? draw() : null);
  return { show, close, refresh };
})();
