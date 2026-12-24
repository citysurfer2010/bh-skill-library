'use strict';
/**
 * BH Vorgänge
 *   /, /actions  what I have to do, with the button that does it
 *   /board       all cases as columns by phase · /list the same as a table · /mine my cases
 *   /c/<V000001> the case as a dialog over the view (?from=actions|board|list|mine)
 *   /settings    case types
 * Loading standard: frame and page head at once, placeholders only when the data takes longer than 100 ms.
 */
(async () => {
  const esc = AppShell.esc;
  const BASE = '/cases';
  const host = document.getElementById('page-host');
  const VIEWS = { actions: 'Aktionen', mine: 'Meine', board: 'Alle Vorgänge', list: 'Alle Vorgänge' };
  /** What the filter bar shows; another address than that needs a new bar. */
  const setNow = () => JSON.stringify(Object.entries(CaseFilters.read()).sort());
  let barShows = '';
  let me = null; let meta = null; let page = null; let shown = ''; let items = []; let ticket = 0;

  const path = () => location.pathname.slice(BASE.length) || '/';
  const openNumber = () => /^\/c\/(V\d{6,})\/?$/i.exec(path())?.[1]?.toUpperCase() || null;
  /** Board and table are one entry: it opens the one used last. */
  const menu = () => ['actions', 'mine', CaseFilters.lastView()];
  function sidebar(active) {
    ModuleSidebar.show({ title: 'Vorgänge', active: active === 'board' || active === 'list' ? CaseFilters.lastView() : active, storageKey: 'cases-sidebar-collapsed', items: [
      ...menu().map((id) => ({ id, label: VIEWS[id], href: `${BASE}/${id}`, icon: id === 'actions' ? 'check' : 'list' })),
      { id: 'settings', label: 'Einstellungen', href: `${BASE}/settings`, icon: 'settings' },
    ] });
  }

  const columns = () => [
    { key: 'title', label: 'Vorgang', width: 270, render: (c) => `<strong>${esc(c.title)}</strong><div class="cs-muted">${esc([c.number, c.type_label, c.private && 'Privat', CaseUI.progress(c)].filter(Boolean).join(' · '))}</div>${c.new_reply ? '<span class="cs-due is-new">Neue Antwort</span>' : ''}<div class="cs-muted cs-phone">${esc([c.subtype_label, c.status_label, c.assignee, CaseUI.euro(c.cost_cents || NaN), c.pay_from && `Zahlen von: ${c.pay_from}`].filter(Boolean).join(' · '))} ${CaseUI.dueBadge(c)}</div>`, sortValue: (c) => c.title },
    { key: 'status_label', label: 'Status', width: 160 },
    { key: 'due_on', label: 'Frist', width: 220, render: (c) => CaseUI.dueBadge(c), sortValue: (c) => c.due_on || '9999' },
    { key: 'cost_cents', label: 'Kosten', width: 140, align: 'right', render: (c) => esc(CaseUI.euro(c.cost_cents || NaN)), sortValue: (c) => c.cost_cents },
    { key: 'pay_from', label: 'Zahlen von', width: 180, render: (c) => esc(c.pay_from || ''), sortValue: (c) => c.pay_from || '' },
    { key: 'subtype_label', label: 'Unterart', width: 180 },
    { key: 'units', label: 'Wohnung', width: 180, render: (c) => esc(c.units.map((u) => u.label).join(', ')), sortValue: (c) => c.units[0]?.label || '' },
    { key: 'assignee', label: 'Wer ist dran', width: 180 },
  ];

  function build(view) {
    shown = view; host.dataset.view = view; CaseFilters.remember(view); barShows = setNow();
    page = BHListPage.render(host, {
      title: VIEWS[view], countLabel: view === 'actions' ? ['Aktion', 'Aktionen'] : ['Vorgang', 'Vorgänge'],
      search: { placeholder: 'Titel, Nummer, Wohnung …', value: CaseFilters.read().q || '', onInput: (q) => { CaseFilters.write({ ...CaseFilters.read(), q }); barShows = setNow(); load(view).catch(fail); } },
      topActions: [{ label: 'Neuer Vorgang', primary: true, onClick: () => CaseNew.open({ meta, me, onDone: (c) => go(`${BASE}/c/${c.number}?from=${view}`) }) }],
      chips: menu().map((key) => ({ key, label: VIEWS[key], href: `${BASE}/${key}` })), chipActive: view,
      toolbarRight: '<div class="cs-filterbar"></div>',
      table: view === 'list' ? { storageKey: 'cases-list', rowId: (c) => c.number, rowHref: (c) => `${BASE}/c/${c.number}?from=list`, groupBy: CaseFilters.groupName(CaseFilters.read().group), emptyMessage: 'Keine Vorgänge für diese Auswahl.', columns: columns() } : undefined,
    });
    // the numbers belong to the heading, the line below is for the filters
    const sub = document.createElement('div'); sub.className = 'bhlp-sub cs-head-sub';
    sub.append(page.root.querySelector('.bhlp-count')); sub.insertAdjacentHTML('beforeend', view === 'actions' ? '<span class="cs-desk">Das wartet auf dich, das Dringendste zuerst.</span>' : '<span class="cs-sum"></span>');
    page.root.querySelector('.bhlp-heading').append(sub);
    CaseFilters.mount(page.root.querySelector('.cs-filterbar'), { meta, view, onChange: () => { barShows = setNow(); load(view).catch(fail); }, onView: (to) => go(`${BASE}/${to}${location.search}`) });
    sidebar(view);
  }

  async function onMove(c, patch) {
    try {
      const type = meta.types.find((t) => t.key === c.type);
      const body = patch.phase ? await CaseActions.phasePatch(type, patch.phase, meta.phases[patch.phase]) : patch;
      if (body && await CaseActions.update(c, body)) Toast.show('Gespeichert', 'success');
    } catch (e) { Toast.show(e.message, 'error'); }
    await load(shown);
  }

  async function loadActions(mine) {
    const data = await CaseUI.slow(() => { page.contentEl.innerHTML = AppShell.skeleton('cards'); }, CasesApi.actions(CaseFilters.read()));
    if (mine !== ticket || shown !== 'actions') return;
    items = [...new Map(data.items.filter((t) => t.case).map((t) => [t.case.number, t.case])).values()]; // the arrows in the dialog go from case to case
    page.setCount(data.items.length);
    CaseActionsPage.render(page.contentEl, data.items, { go, done: () => load('actions') });
  }

  async function load(view) {
    const mine = ++ticket;
    if (view === 'actions') { await loadActions(mine); return; }
    const filter = { ...CaseFilters.read(), ...(view === 'mine' ? { who: 'me', phase: 'open,in_progress,waiting' } : view === 'board' ? { phase: 'open,in_progress,waiting,done' } : {}) };
    const data = await CaseUI.slow(() => { if (page.table) page.table.setLoading(true); else page.contentEl.innerHTML = AppShell.skeleton('cards'); }, CasesApi.list(filter));
    if (mine !== ticket || shown !== view) return;
    items = data.items;
    const groupBy = CaseFilters.groupName(CaseFilters.read().group);
    page.root.querySelector('.cs-sum').textContent = data.cost_cents ? `Kosten ${CaseUI.euro(data.cost_cents)}` : '';
    if (view === 'list') { page.table.o.groupBy = groupBy; page.table.setRows(items); }
    else { page.setCount(items.length); (view === 'board' ? CaseBoard : CaseMine).render(page.contentEl, items, meta, { onMove, groupBy }); }
  }

  async function detail(number, view) {
    const c = await CasesApi.get(number);
    if (openNumber() !== number) return; // the person has moved on meanwhile
    const i = items.findIndex((x) => x.number === c.number);
    const stay = (x) => () => go(`${BASE}/c/${x.number}?from=${view}`);
    const options = { title: esc(c.title), storageKey: 'cases-detail', body: '', position: i >= 0 ? `${i + 1} von ${items.length}` : '',
      prev: i > 0 ? stay(items[i - 1]) : null, next: i >= 0 && i < items.length - 1 ? stay(items[i + 1]) : null, onClose: () => { if (path().startsWith('/c/')) go(CaseFilters.carry(`${BASE}/${view}`)); } };
    if (CaseModal.isOpen()) CaseModal.update(options); else CaseModal.open(options);
    AppShell.crumbs([['BH Vorgänge', `${BASE}/`], [VIEWS[view], CaseFilters.carry(`${BASE}/${view}`)], [c.number]]);
    CasePanel.bind(document.querySelector('.bh-sd-body'), c, { meta, me,
      // a late answer of another case must not rename the one open now
      onChange: (next) => { const head = document.getElementById('bh-sd-title'); if (head && openNumber() === next.number) head.textContent = next.title; CasesApi.meta().then((m) => { meta = m; return load(view); }).catch(fail); },
      onGone: () => { Toast.show('Gelöscht', 'success'); go(CaseFilters.carry(`${BASE}/${view}`)); } });
  }

  async function route() {
    const p = path().replace(/\/$/, '') || '/';
    const number = openNumber();
    const from = new URLSearchParams(location.search).get('from');
    const view = number ? (VIEWS[from] ? from : 'actions') : p === '/' ? 'actions' : p.slice(1);
    sidebar(view);
    if (!meta) [me, meta] = await CaseUI.slow(() => AppShell.loading(host, VIEWS[view] || 'Einstellungen'), Promise.all([CasesApi.me(), CasesApi.meta()]));
    Navbar.render('home', me);
    if (view === 'settings') {
      shown = view; host.dataset.view = view; CaseModal.close({ silent: true });
      AppShell.crumbs([['BH Vorgänge', `${BASE}/`], ['Einstellungen']]);
      CaseSettings.render(host, meta, async () => { meta = await CasesApi.meta(); await route(); });
      return;
    }
    if (shown !== view || !host.contains(page?.root) || barShows !== setNow()) { items = []; build(view); }
    if (number) { if (!items.length) await load(view); await detail(number, view); return; }
    AppShell.crumbs([['BH Vorgänge', `${BASE}/`], [VIEWS[view]]]);
    CaseModal.close({ silent: true });
    await load(view);
  }

  const fail = (e) => Toast.show(e.message || 'Fehler beim Laden', 'error');
  const go = (href) => { history.pushState(null, '', href.includes(`${BASE}/c/`) ? CaseFilters.carry(href) : href); CaseModal.at(); route().catch(fail); };
  AppShell.links(`${BASE}/`, go);
  window.addEventListener('popstate', () => CaseModal.moved(() => route().catch(fail)));
  Navbar.render('home', null);
  route().catch(fail);
})();
