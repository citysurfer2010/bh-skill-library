'use strict';
/**
 * BH Immobilien
 *   lists    /units (start) /buildings /agreements /deposits /statements /contracts /accounts  (?view=&q=&year=)
 *   records  /u/ /p/ /ra/ /kt/ /sc/ /ba/<number> (?tab=details|related|costs|history) in the side panel, their list behind it
 *   other    /suggestions take over from finance · /archive bring back
 *   dialog   /nk/NK-… or /nk/RA-…/<year>: one statement above the list or record it was opened from
 * View and search of every list are kept while going to records and back. Loading standard: frame and page head at once,
 * placeholders only when the data takes longer than 100 ms. `opened` counts: an answer for an earlier record never writes into the current one.
 */
(async () => {
  const esc = AppShell.esc;
  const BASE = '/properties';
  const host = document.getElementById('page-host');
  const VIEWS = { units: 'Einheiten', buildings: 'Gebäude', agreements: 'Mietverhältnisse', deposits: 'Kautionen', statements: 'Nebenkosten', repairs: 'Reparaturen', payments: 'Laufende Zahlungen', contracts: 'Verträge', accounts: 'Konten', suggestions: 'Aus Finanzen übernehmen', archive: 'Archiv' };
  const ICONS = { units: 'home', buildings: 'building', agreements: 'users', deposits: 'euro', statements: 'calendar', repairs: 'page', payments: 'euro', contracts: 'page', accounts: 'grid', suggestions: 'inbox', archive: 'folder' };
  /** path segment → [object, list behind]; a P-number under /p/ is a property */
  const RECORDS = { u: ['unit', 'units'], p: ['building', 'buildings'], ra: ['agreement', 'agreements'], kt: ['deposit', 'deposits'], sc: ['contract', 'contracts'], ba: ['bank_account', 'accounts'], z: ['meter', 'units'] };
  const state = Object.fromEntries(Object.keys(PropLists).map((k) => [k, { view: '', q: '', year: '' }]));
  let me = null; let page = null; let shown = ''; let items = []; let ticket = 0; let opened = 0; let tab = 'details'; let open = 0;

  const path = () => location.pathname.slice(BASE.length).replace(/\/$/, '') || '/';
  const isRecord = () => /^\/(u|p|ra|kt|sc|ba|z|nk)\//.test(path());
  const query = (view) => { const s = state[view]; const q = s ? new URLSearchParams(Object.entries(s).filter(([, v]) => v)).toString() : ''; return q ? `?${q}` : ''; };
  const listUrl = (view) => `${BASE}/${view}${query(view)}`;
  /** The address of the shown list follows its view and search, so going back finds both again. */
  const keep = (view) => { if (!isRecord()) history.replaceState(history.state, '', listUrl(view)); };

  const sidebar = (active) => ModuleSidebar.show({ title: 'Immobilien', active, storageKey: 'properties-sidebar-collapsed',
    items: Object.entries(VIEWS).map(([id, label]) => ({ id, label, href: listUrl(id), icon: ICONS[id], count: id === 'suggestions' && open ? open : '' })) });

  /** Only when something is open; finance being away is no reason for a message here. */
  async function countSuggestions() {
    try {
      const s = await PropApi.suggestions();
      const total = (text) => Number(String(text || '').split(' von ')[1]) || 0;
      open = total(s.units_shown) + total(s.contracts_shown);
    } catch { open = 0; }
    if (open) sidebar(shown);
  }

  function build(view) {
    shown = view; host.dataset.view = view;
    const def = PropLists[view];
    const add = def?.create ? { label: def.create, primary: true, onClick: () => Promise.resolve(def.add(go)).catch(fail) }
      : view === 'buildings' ? { label: 'Neue Liegenschaft', primary: true, onClick: () => PropForm.open({ object: 'property', onDone: () => load(view) }).catch(fail) } : null;
    const table = def && !def.render;
    page = BHListPage.render(host, {
      title: VIEWS[view], countLabel: def ? [def.one, def.many] : undefined, toolbar: !!def, topActions: add ? [add] : [],
      search: def ? { placeholder: def.search, value: state[view].q, onInput: (q) => { state[view].q = q; keep(view); load(view).catch(fail); } } : undefined,
      toolbarRight: def?.year ? '<div class="pr-yearpick" data-year-pick></div>' : '',
      onChip: (key) => { state[view].view = key; keep(view); load(view).catch(fail); },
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
    const data = await PropUI.slow(() => page.table?.setLoading(true), PropApi.lists(view, state[view]));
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
      const data = await PropUI.slow(() => { page.contentEl.innerHTML = AppShell.skeleton('cards'); }, view === 'buildings' ? PropApi.portfolio() : view === 'archive' ? PropArchive.load() : PropApi.suggestions());
      if (mine !== ticket || shown !== view) return;
      items = [];
      ({ buildings: PropPlace, suggestions: PropSuggest, archive: PropArchive })[view].view(page.contentEl, data, () => load(view));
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
    const [kind, view] = RECORDS[segment];
    const object = kind === 'building' && number.startsWith('P-') ? 'property' : kind;
    const i = view !== 'statements' && PropLists[view] ? items.findIndex((x) => x.number === number) : -1;
    const mine = ++opened;
    const root = drawer(view, number, i);
    const ctx = { tab, alive: () => mine === opened && root.isConnected, onChange: () => load(view),
      setTab: (t) => { tab = t; history.replaceState(history.state, '', `${BASE}/${segment}/${number}?tab=${t}`); },
      onData: (name) => {
        root.querySelector('[data-wait]')?.remove();
        const head = document.getElementById('bh-sd-title'); if (head) head.textContent = name;
        AppShell.crumbs([['BH Immobilien', `${BASE}/`], [VIEWS[view], listUrl(view)], [name]]);
      } };
    try { await PropRecord.show(root, object, number, ctx); } catch (e) {
      if (ctx.alive()) root.innerHTML = PropUI.hint(e.message, 'blocking');
      console.error(e); // a mistake in a page has to show up in the browser tests, which cannot see a caught error
      throw e;
    }
  }

  async function route() {
    statement.forward();
    if (statement.is()) {
      if (!me) { me = await PropUI.slow(() => AppShell.loading(host, VIEWS.statements), PropApi.me()); countSuggestions(); }
      Navbar.render('home', me);
      await statement.show();
      return;
    }
    statement.leave();
    const p = path();
    const [, segment, number] = /^\/(u|p|ra|kt|sc|ba|z)\/([A-Z]+-\d+)$/i.exec(p) || [];
    const view = segment ? RECORDS[segment.toLowerCase()][1] : VIEWS[p.slice(1)] ? p.slice(1) : 'units';
    const params = new URLSearchParams(location.search);
    if (!segment && state[view]) Object.keys(state[view]).forEach((k) => { state[view][k] = params.get(k) || ''; });
    tab = params.get('tab') || 'details';
    sidebar(view);
    if (!me) { me = await PropUI.slow(() => AppShell.loading(host, VIEWS[view]), PropApi.me()); countSuggestions(); }
    Navbar.render('home', me);
    const fresh = shown !== view || !host.contains(page?.root);
    if (fresh) build(view); else if (!segment && page.searchEl) page.searchEl.value = state[view].q;
    if (segment) { if (fresh) await load(view); await detail(segment.toLowerCase(), number.toUpperCase()); return; }
    AppShell.crumbs([['BH Immobilien', `${BASE}/`], [VIEWS[view]]]);
    opened += 1;
    BHSideDrawer.close({ silent: true });
    await load(view);
  }

  const fail = (e) => Toast.show(e.message || 'Fehler beim Laden', 'error');
  const statement = PropStatementRoute.create({
    path, go: (href, replace) => go(href, replace), items: () => items, shown: () => shown, listUrl: () => listUrl('statements'), reload: () => load(shown),
    /** Opened by a link: the list of the year stands behind the dialog. */
    async behind(year) {
      if (page && host.contains(page.root)) return;
      Object.assign(state.statements, { view: '', q: '', year: String(year) });
      sidebar('statements'); build('statements');
      AppShell.crumbs([['BH Immobilien', `${BASE}/`], [VIEWS.statements, listUrl('statements')]]);
      await load('statements');
    },
  });
  /** depth: how many steps back stay inside the app. */
  const go = (href, replace = false) => {
    // inside the statement dialog (arrows, other versions) the step back stays "close"
    const stays = replace || (path().startsWith('/nk/') && href.startsWith(`${BASE}/nk/`));
    history[stays ? 'replaceState' : 'pushState']({ depth: stays ? history.state?.depth || 0 : (history.state?.depth || 0) + 1 }, '', href);
    route().catch(fail);
  };
  AppShell.links(`${BASE}/`, (href) => go(href));
  window.addEventListener('popstate', () => route().catch(fail));
  Navbar.render('home', null);
  route().catch(fail);
})();
