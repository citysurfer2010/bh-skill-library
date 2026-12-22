'use strict';
/**
 * One statement in the large dialog (BHRecordModal), at its own address: /properties/statements/NK-0002, without a saved statement
 * /properties/statements/RA-0002/2025. The address follows what is shown; a replaced version says what replaced it.
 *   PropStatementModal.show(target, ctx) · .close()   target: { number } | { agreement, year }
 *   ctx: { close(), changed(), background(year), neighbors(info) → { position, prev, next } }
 */
window.PropStatementModal = (() => {
  const { esc } = PropUI;
  let shell = null; let m = null; let ctx = null;
  const fail = (e) => Toast.show(e.message, 'error');
  const attempt = async (work) => { try { await work(); } catch (e) { fail(e); } };
  const el = (sel) => shell.el.querySelector(sel);

  function close() {
    if (!shell) return;
    document.querySelectorAll('dialog.bh-modal[open]').forEach((d) => d.close()); // what was asked on top goes along
    m?.letter?.destroy();
    shell.destroy(); shell = null; m = null;
  }

  function frame() {
    shell.body.innerHTML = `<div class="pr-nk" data-view="calc"><div class="pr-nk-main"><div data-calc-part><div data-result><p class="pr-muted">Rechnet …</p></div>${PropPreview.INPUTS}</div><div class="pr-nk-doc" data-doc hidden></div></div>
      <aside class="pr-nk-side" aria-label="Nächster Schritt"><div data-progress></div><div class="pr-nk-card" data-card></div><div class="pr-nk-card" data-info></div></aside></div>`;
    shell.foot.innerHTML = '<details class="pr-nk-menu" hidden><summary class="bh-btn">Weitere</summary><div data-menu></div></details><span></span><button type="button" class="bh-btn" data-rm="close">Schließen</button>';
  }

  /** The way back to a list or to the year of a discarded draft when there is nothing to show. */
  function message(html) {
    shell.head.innerHTML = '<h2 id="bh-rm-title">Nebenkostenabrechnung</h2>';
    shell.body.innerHTML = `<div class="pr-nk-main">${html}</div>`;
    shell.foot.innerHTML = '<span></span><button type="button" class="bh-btn" data-rm="close">Schließen</button>';
    shell.nav({});
  }

  async function show(target, context) {
    ctx = context;
    PropSteps.style();
    if (!shell) {
      shell = BHRecordModal.open({ onClose: () => ctx.close(), onCopy: () => PropUI.copy(location.href, 'Link kopiert') });
      shell.el.addEventListener('click', onClick);
      shell.el.addEventListener('change', onChange);
      shell.el.addEventListener('submit', (e) => { e.preventDefault(); attempt(async () => { m.over = read(); await draw(); }); });
    }
    m?.letter?.destroy();
    const mine = { ticket: 0, pinned: null, repairs: false, over: {}, choices: {}, correcting: false, chosen: new Set(), view: 'calc', docMode: '', p: null, status: null, viewing: null };
    m = mine;
    frame();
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
      m.letter = PropLetter.panel({ doc: el('[data-doc]'), changed: () => changed(), redraw: () => render() });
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
  async function draw({ fill = false } = {}) {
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
    if (late()) return;
    Object.assign(mine, { p, viewing, status });
    if (!viewing && !mine.correcting) mine.pinned = p.statement?.number || null;
    mine.choices = mine.inputs(p, fill);
    address();
    render();
  }

  function address() {
    const number = m.viewing ? m.viewing.number : m.p.statement?.number || m.p.corrects;
    history.replaceState(history.state, '', number ? PropPaths.statement(number) : PropPaths.statement(m.agreement, m.year));
    shell.nav(ctx.neighbors({ agreement: m.agreement, year: m.year, number }));
  }

  function render() {
    if (!m?.p) return;
    const { p, viewing, status } = m;
    const step = PropSteps.stepOf(p, status, viewing);
    const tabs = !!status && (!viewing || !!status.letter);
    if (!tabs) m.view = 'calc';
    if (!m.docMode || !status?.letter) m.docMode = status?.letter ? 'letter' : 'draft';
    const doc = m.view === 'doc';
    const draftLetter = doc && m.docMode === 'draft' && !viewing && step > 1;
    shell.head.innerHTML = PropSteps.head(p, { step, viewing, view: m.view, tabs });
    el('.pr-nk').dataset.view = m.view;
    el('[data-calc-part]').hidden = doc; el('[data-doc]').hidden = !doc;
    m.hintsOpen = !!el('[data-hints]')?.open;
    el('[data-result]').innerHTML = PropPreview.result(p, m);
    el('[data-override]').hidden = p.released || !!viewing;
    el('[data-only]').checked = m.repairs;
    el('[data-progress]').innerHTML = viewing || p.cancelled ? '' : PropSteps.progress(step);
    const card = () => { el('[data-card]').innerHTML = PropSteps.card(p, { step, viewing, view: m.view, draftLetter, ready: m.letter.ready(), blocked: PropPreview.blocked(p), letter: status }); };
    if (doc) { m.letter.show(status, { mode: m.docMode, editable: !viewing, note: p.released ? '' : p.stale ? 'Die Vorschau zeigt den gespeicherten Entwurf. Bitte neu speichern.' : 'Die Abrechnung ist noch nicht freigegeben.' }, el('[data-info]'), () => { if (m?.p === p && m.view === 'doc') card(); }); } else {
      el('[data-info]').innerHTML = p.released && !viewing && !p.cancelled && p.statement ? PropDelivery.section(p) : '';
    }
    card();
    const menu = PropSteps.menu(p, { step, viewing, letter: status });
    el('[data-menu]').innerHTML = menu;
    el('.pr-nk-menu').hidden = !menu.trim();
    // what was focused may have been drawn anew: the focus stays in the dialog, at its title
    const title = el('#bh-rm-title'); title.tabIndex = -1;
    if (document.activeElement === shell.el || document.activeElement === document.body) title.focus({ preventScroll: true });
  }

  /** After something was done: computed anew, and the list behind the dialog follows. */
  async function changed({ fill = false } = {}) {
    await draw({ fill });
    await ctx.changed();
  }
  const anew = async () => { Object.assign(m, { over: {}, correcting: false, pinned: null, docMode: '' }); await changed({ fill: true }); };

  const ACTIONS = {
    async save() {
      m.over = read();
      const out = await PropApi.saveStatement(m.agreement, { ...query(), version: m.p.statement?.version });
      Object.assign(m, { pinned: out.statement.number, correcting: false });
      Toast.show('Entwurf gespeichert', 'success');
      await changed();
    },
    release: () => PropPreview.confirmRelease(m.p, anew),
    discard: () => PropPreview.confirmDiscard(m.p, anew),
    cancel: () => PropPreview.confirmCancel(m.p, anew),
    async correct() { Object.assign(m, { correcting: true, over: {}, pinned: null, view: 'calc' }); await draw({ fill: true }); },
    review() { m.view = 'doc'; render(); },
    'new-letter': () => { Object.assign(m, { view: 'doc', docMode: 'draft' }); render(); },
    'letter-release': () => m.letter.release(async () => { m.docMode = ''; await changed(); }),
    send: () => m.letter.send(() => changed()),
    year: () => m.letter.year(() => changed()),
    template: () => m.letter.template(async () => { render(); }),
  };

  async function decide(decision) {
    const reason = el('[data-reason]').value.trim();
    await PropApi.decideRepairs(m.agreement, { ...m.period, items: [...m.chosen].map((cost_ref) => ({ cost_ref, decision, reason })) });
    m.chosen.clear();
    await changed();
  }

  function onClick(e) {
    if (!m?.p) return;
    const view = e.target.closest('button[data-view]');
    if (view) { m.view = view.dataset.view; render(); el(`button[data-view="${m.view}"]`)?.focus(); return; }
    const d = e.target.closest('[data-decide]');
    if (d) { attempt(() => decide(d.dataset.decide)); return; }
    if (e.target.closest('[data-act="delivery"]')) { PropDelivery.run(m.p, () => changed()); return; }
    if (e.target.closest('[data-doc-mode]')) { m.docMode = e.target.closest('[data-doc-mode]').dataset.docMode; render(); return; }
    const go = e.target.closest('[data-go]');
    if (!go || go.disabled) return;
    el('.pr-nk-menu').open = false;
    if (go.dataset.go === 'send') go.disabled = true;
    attempt(async () => { try { await ACTIONS[go.dataset.go](); } catch (x) { render(); throw x; } });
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
