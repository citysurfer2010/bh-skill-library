'use strict';
/**
 * BH Immobilien
 *   lists    /units (start) /buildings /agreements /deposits /statements /contracts /accounts  (?view=&q=&year=)
 *   records  /units/ /buildings/ /agreements/ … <number> (prop-paths.js, ?tab=details|related|costs|history) in the side panel, their list behind it
 *   other    /suggestions take over from finance · /archive bring back
 *   dialog   /statements/NK-… or /statements/RA-…/<year>: one statement above the list or record it was opened from
 * View and search of every list are kept while going to records and back. Loading standard: frame and page head at once,
 * placeholders only when the data takes longer than 100 ms. `opened` counts: an answer for an earlier record never writes into the current one.
 */
(async () => {
  const esc = AppShell.esc;
  const BASE = '/properties';
  const host = document.getElementById('page-host');
  const VIEWS = Object.fromEntries(PropModules.PAGES.map((p) => [p.id, p.title]));
  const state = Object.fromEntries(Object.keys(PropLists).map((k) => [k, { view: '', q: '', year: '' }]));
  let me = null; let page = null; let shown = ''; let items = []; let ticket = 0; let opened = 0; let tab = 'details';

  const path = () => location.pathname.slice(BASE.length).replace(/\/$/, '') || '/';
  /** → [segment, number] of a record in the side panel, else []. */
  const recordOf = (p) => { const [, segment = '', number] = /^\/([a-z]+)\/([A-Z]+-\d+)$/i.exec(p) || []; return PropPaths.PANELS[segment.toLowerCase()] ? [segment.toLowerCase(), number] : []; };
  const isRecord = () => !!recordOf(path())[0] || PropStatementRoute.isDialog(path());
  const query = (view) => { const s = state[view]; const q = s ? new URLSearchParams(Object.entries(s).filter(([, v]) => v)).toString() : ''; return q ? `?${q}` : ''; };
  const listUrl = (view) => `${BASE}${PropModules.pageOf(view).path}${query(view)}`;
  /** The address of the shown list follows its view and search, so going back finds both again. */
  const keep = (view) => { if (!isRecord()) history.replaceState(history.state, '', listUrl(view)); };

  const nav = PropNav.create((view) => listUrl(view));
  const { sidebar, crumbs, count } = nav;
  const draw = () => nav.draw(me);

  function build(view) {
    shown = view; host.dataset.view = view;
    const def = PropLists[view];
    const add = def?.create ? { label: def.create, primary: true, onClick: () => Promise.resolve(def.add(go)).catch(fail) }
      : view === 'buildings' ? { label: 'Neue Liegenschaft', primary: true, onClick: () => PropForm.open({ object: 'property', onDone: () => load(view) }).catch(fail) } : null;
    const table = def && !def.render;
    page = BHListPage.render(host, {
      title: VIEWS[view], countLabel: def ? [def.one, def.many] : undefined, toolbar: !!def, topActions: add ? [add] : [],
      search: def ? { placeholder: def.search, value: state[view].q, onInput: (q) => { state[view].q = q; keep(view); load(view).catch(fail); } } : undefined,
      toolbarRight: def?.year ? '<div class="pr-yearpick" data-year-pick></div>' : def?.toolbar || '',
      onChip: (key) => { if (def.links?.[key]) { go(def.links[key]); return; } state[view].view = key; keep(view); load(view).catch(fail); },
      content: def ? '' : undefined,
      table: table ? { storageKey: `properties-${view}`, rowId: def.rowId, rowHref: def.href, emptyMessage: def.empty, columns: def.columns(),
        onChange: (n) => page?.contentEl.classList.toggle('pr-onepage', n <= 50) } : undefined,
    });
    if (def?.render) page.contentEl.classList.add('pr-custom');
    if (def?.totals) page.contentEl.insertAdjacentHTML('beforebegin', '<div class="pr-summarybar" data-totals hidden></div>');
    if (def?.year) {
      const now = Number(PropUI.today().slice(0, 4));
      const years = [0, 1, 2, 3, 4, 5].map((i) => ({ value: String(now - i), label: `Jahr ${now - i}` }));
      const select = BHSelectCore.create(page.root.querySelector('[data-year-pick]'), { value: state[view].year || String(def.thisYear ? now : now - 1), label: def.thisYear ? 'Jahr der Reparaturen' : 'Abrechnungsjahr', searchable: false, options: years,
        onChange: (v) => { state[view].year = v; select.update({ value: v }); keep(view); load(view).catch(fail); } });
    }
  }

  /** What an empty table says depends on why it is empty. */
  const emptyText = (def, data) => {
    if (state[shown].q) return `Keine Treffer für „${state[shown].q}“. Suche leeren oder eine andere Ansicht wählen.`;
    const all = data.views.find((v) => v.key === 'all');
    return all?.count ? `In dieser Ansicht steht nichts. „Alle“ zeigt ${all.count === 1 ? 'den einen Eintrag' : `alle ${all.count} Einträge`}.` : def.empty;
  };

  async function list(view, mine) {
    const def = PropLists[view];
    const data = await PropUI.slow(() => page.table?.setLoading(true), def.fetch ? def.fetch(state[view]) : PropApi.lists(view, state[view]));
    await def.prepare?.(data);
    if (mine !== ticket || shown !== view) return;
    items = data.items;
    page.setChips(data.views.map((v) => ({ key: v.key, label: v.label, count: v.count })), data.view);
    page.root.querySelector('.bhlp-chip.is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (def.render) { page.setCount(data.total); def.render(page.contentEl, data, () => load(view)); return; }
    page.table.o.emptyMessage = emptyText(def, data);
    page.table.setRows(items);
    const bar = page.root.querySelector('[data-totals]');
    if (bar) {
      const html = def.totals(data.summary, data); const fold = bar.querySelector('details')?.open;
      bar.hidden = !html || (!items.length && !!data.summary); bar.innerHTML = html;
      if (fold) bar.querySelector('details').open = true;
    }
  }

  async function load(view) {
    const mine = ++ticket;
    try {
      if (PropLists[view]) { await list(view, mine); return; }
      const data = await PropUI.slow(() => { page.contentEl.innerHTML = AppShell.skeleton('cards'); }, view === 'buildings' ? PropApi.portfolio() : view === 'archive' ? PropArchive.load() : view === 'rent-steps' ? PropRentSteps.load() : PropApi.suggestions());
      if (mine !== ticket || shown !== view) return;
      items = [];
      ({ buildings: PropPlace, suggestions: PropSuggest, archive: PropArchive, 'rent-steps': PropRentSteps })[view].view(page.contentEl, data, () => load(view));
    } catch (e) {
      if (mine !== ticket) return;
      if (page.table) page.table.setRows([]); else page.contentEl.innerHTML = `<div class="pr-grid">${PropUI.hint(e.message, 'blocking')}</div>`;
      fail(e);
    }
  }

  const phone = () => window.matchMedia('(max-width: 720px), (max-height: 500px)').matches;
  /** On the phone "Zurück" goes to where one came from, on the desktop "Schließen" goes to the list. */
  const close = (view) => { if (!isRecord()) return; if (phone() && history.state?.depth) history.back(); else go(listUrl(view)); };

  function drawer(view, title, i) {
    const to = (x) => go(PropLists[view].href(x));
    const options = { title: esc(title), label: title, storageKey: 'properties-record', width: Math.min(680, Math.max(520, Math.round(window.innerWidth * 0.46))), body: '<p class="pr-muted" data-wait>Lädt …</p>',
      position: i >= 0 ? `${i + 1} von ${items.length}` : '', prev: i > 0 ? () => to(items[i - 1]) : null, next: i >= 0 && i < items.length - 1 ? () => to(items[i + 1]) : null, onClose: () => close(view) };
    if (BHSideDrawer.isOpen()) BHSideDrawer.update(options); else BHSideDrawer.open(options);
    return document.querySelector('.bh-sd-body');
  }

  async function detail(segment, number) {
    const [object, view] = PropPaths.PANELS[segment];
    const i = view !== 'statements' && PropLists[view] ? items.findIndex((x) => x.number === number) : -1;
    const mine = ++opened;
    const root = drawer(view, number, i);
    const ctx = { tab, alive: () => mine === opened && root.isConnected, onChange: () => load(view),
      setTab: (t) => { tab = t; history.replaceState(history.state, '', `${BASE}/${segment}/${number}?tab=${t}`); },
      onData: (name) => {
        root.querySelector('[data-wait]')?.remove();
        const head = document.getElementById('bh-sd-title'); if (head) head.textContent = name;
        crumbs(view, name);
      } };
    try { await PropRecord.show(root, object, number, ctx); } catch (e) {
      if (ctx.alive()) root.innerHTML = PropUI.hint(e.message, 'blocking');
      console.error(e); // a mistake in a page has to show up in the browser tests, which cannot see a caught error
      throw e;
    }
  }

  async function route() {
    statement.forward(); PropNotice.sync({ go, fail, reload: () => load(shown).then(route) });
    if (statement.is()) {
      sidebar('statements');
      if (!me) { me = await PropUI.slow(() => AppShell.loading(host, VIEWS.statements), PropApi.me()); count(); }
      draw();
      await statement.show();
      return;
    }
    statement.leave();
    const p = path();
    const ledger = PropLedgerRoute.match(p);
    if (ledger) {
      const view = ledger.view;
      sidebar(view);
      if (!me) { me = await PropUI.slow(() => AppShell.loading(host, VIEWS[view]), PropApi.me()); count(); }
      draw();
      shown = ''; opened += 1; ticket += 1;
      BHSideDrawer.close({ silent: true });
      host.dataset.view = view;
      if (!ledger.number) crumbs(view);
      await PropLedgerRoute.show(host, ledger, { go, fail, title: (name) => crumbs('ledger', name), changed: () => count() });
      return;
    }
    PropLedgerRoute.leave();
    const adjust = PropAdjustRoute.match(p);
    if (!adjust) PropAdjustRoute.leave();
    const [segment, number] = recordOf(p);
    const view = adjust ? 'rent-adjustments' : segment ? PropPaths.PANELS[segment][1] : VIEWS[p.slice(1)] ? p.slice(1) : 'units';
    const params = new URLSearchParams(location.search);
    if (!segment && state[view] && !(adjust && (adjust.ref || params.get('modal')))) Object.keys(state[view]).forEach((k) => { state[view][k] = params.get(k) || ''; }); // a dialog of the adjustments has its own address: what stands behind it stays
    tab = params.get('tab') || 'details';
    sidebar(view);
    if (!me) { me = await PropUI.slow(() => AppShell.loading(host, VIEWS[view]), PropApi.me()); count(); }
    draw();
    if (adjust?.values) { shown = ''; opened += 1; ticket += 1; BHSideDrawer.close({ silent: true }); host.dataset.view = view; crumbs(view, 'Werte und Regeln'); await PropAdjustRoute.values(host, { go, fail }); return; }
    const fresh = shown !== view || !host.contains(page?.root);
    if (fresh) build(view); else if (!segment && page.searchEl) page.searchEl.value = state[view].q;
    if (segment) { if (fresh) await load(view); await detail(segment, number.toUpperCase()); return; }
    crumbs(view);
    opened += 1;
    BHSideDrawer.close({ silent: true });
    if (!adjust || fresh || !adjust.ref) await load(view);
    if (adjust) await PropAdjustRoute.show(adjust, { go, fail, reload: () => load(view) });
  }

  const fail = (e) => Toast.show(e.message || 'Fehler beim Laden', 'error');
  const statement = PropStatementRoute.create({
    path, go: (href, replace) => go(href, replace), items: () => items, shown: () => shown, listUrl: () => listUrl('statements'), reload: () => load(shown),
    /** Opened by a link: the list of the year stands behind the dialog. */
    async behind(year) {
      if (page && host.contains(page.root)) return;
      Object.assign(state.statements, { view: '', q: '', year: String(year) });
      sidebar('statements'); build('statements');
      crumbs('statements');
      await load('statements');
    },
  });
  /** depth: how many steps back stay inside the app. */
  const go = (href, replace = false) => {
    // inside the statement dialog (arrows, other versions) the step back stays "close"
    const stays = replace || (PropStatementRoute.isDialog(path()) && href.startsWith(`${BASE}/statements/`));
    const entry = stays ? { depth: history.state?.depth || 0, inner: history.state?.inner || 0 } : { depth: (history.state?.depth || 0) + 1 };
    history[stays ? 'replaceState' : 'pushState'](entry, '', href);
    route().catch(fail);
  };
  AppShell.links(`${BASE}/`, (href) => go(href));
  window.addEventListener('popstate', () => route().catch(fail));
  Navbar.render('estate', null);
  route().catch(fail);
})();
