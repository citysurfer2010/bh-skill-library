'use strict';
/**
 * BH Immobilien
 *   /              units (start) · /buildings properties and buildings · /suggestions take over from finance · /archive bring back
 *   /u/<U-0001>    one unit in the side panel (?tab=agreement) · /p/<B-0001 | P-0001> a building or property
 * Loading standard: frame and page head at once, placeholders only when the data takes longer than 100 ms.
 * Paging through the panel: `opened` counts, an answer for an earlier record never writes into the current one.
 */
(async () => {
  const esc = AppShell.esc;
  const BASE = '/properties';
  const host = document.getElementById('page-host');
  const VIEWS = { units: 'Einheiten', buildings: 'Gebäude', suggestions: 'Abgleich', archive: 'Archiv' };
  const ICONS = { units: 'list', buildings: 'building', suggestions: 'inbox', archive: 'folder' };
  let me = null; let page = null; let shown = ''; let items = []; let ticket = 0; let opened = 0; let tab = 'unit';
  const filter = { q: '', kind: '', usage: '', gaps: '' };

  const path = () => location.pathname.slice(BASE.length) || '/';
  const sidebar = (active) => ModuleSidebar.show({ title: 'Immobilien', active, storageKey: 'properties-sidebar-collapsed',
    items: Object.entries(VIEWS).map(([id, label]) => ({ id, label, href: `${BASE}/${id}`, icon: ICONS[id] })) });

  const gaps = (u) => u.gaps.map((g) => PropUI.badge(g, 'warn')).join(' ');
  const columns = () => [
    { key: 'unit_no', label: 'Einheit', width: 220, render: (u) => `<strong>${esc(`${u.address}, ${u.unit_no}`)}</strong><div class="pr-muted">${esc([u.labels.kind, u.labels.usage, u.city].filter(Boolean).join(' · '))}</div>
      <div class="pr-muted pr-phone">${esc([u.tenants, u.cold_rent_cents !== null && `Kalt ${PropUI.euro(u.cold_rent_cents)}`, u.advance_cents !== null && `VZ ${PropUI.euro(u.advance_cents)}`, u.house_money_cents !== null && `Hausgeld ${PropUI.euro(u.house_money_cents)}`, u.end_on && `bis ${PropUI.date(u.end_on)}`].filter(Boolean).join(' · '))}</div><div class="pr-phone">${gaps(u)}</div>`, sortValue: (u) => `${u.address} ${u.unit_no}` },
    { key: 'tenants', label: 'Mieter', width: 140 },
    { key: 'cold_rent_cents', label: 'Kaltmiete', width: 105, align: 'right', render: (u) => PropUI.euro(u.cold_rent_cents) },
    { key: 'advance_cents', label: 'Vorausz.', width: 105, align: 'right', render: (u) => PropUI.euro(u.advance_cents) },
    { key: 'house_money_cents', label: 'Hausgeld', width: 105, align: 'right', render: (u) => PropUI.euro(u.house_money_cents) },
    { key: 'end_on', label: 'Ende', width: 110, render: (u) => PropUI.date(u.end_on) },
    { key: 'gaps', label: 'Lücken', width: 200, render: gaps, sortValue: (u) => u.gaps.length },
  ];

  const create = (object, onDone) => PropForm.open({ object, onDone }).catch(fail);

  function build(view) {
    shown = view; host.dataset.view = view;
    const actions = view === 'units' ? [{ label: 'Neue Einheit', primary: true, onClick: () => create('unit', (u) => (u ? go(`${BASE}/u/${u.number}`) : null)) }]
      : view === 'buildings' ? [{ label: 'Neue Liegenschaft', primary: true, onClick: () => create('property', () => load(view)) }] : [];
    page = BHListPage.render(host, {
      title: VIEWS[view], countLabel: view === 'units' ? ['Einheit', 'Einheiten'] : ['Eintrag', 'Einträge'], toolbar: view === 'units',
      search: view === 'units' ? { placeholder: 'Anschrift, Nummer, Mieter …', value: filter.q, onInput: (q) => { filter.q = q; load(view).catch(fail); } } : undefined,
      topActions: actions, toolbarRight: '<div class="pr-filters"><div data-filter="kind"></div><div data-filter="usage"></div><button type="button" class="bhlp-btn" data-gaps aria-pressed="false">Nur mit Lücken</button></div>',
      table: view === 'units' ? { storageKey: 'properties-units', rowId: (u) => u.number, rowHref: (u) => `${BASE}/u/${u.number}`, emptyMessage: 'Keine Einheiten für diese Auswahl.', columns: columns() } : undefined,
    });
    if (view !== 'units') return;
    const pick = (key, label, options) => {
      const s = BHSelectCore.create(page.root.querySelector(`[data-filter="${key}"]`), { value: filter[key], label, options: [{ value: '', label }, ...options.map(([value, text]) => ({ value, label: text }))],
        onChange: (v) => { filter[key] = v; s.update({ value: v }); load('units').catch(fail); } });
    };
    pick('kind', 'Alle Arten', [['flat', 'Wohnung'], ['parking', 'Stellplatz'], ['cellar', 'Keller'], ['commercial', 'Gewerbe']]);
    pick('usage', 'Jede Nutzung', [['rented', 'Vermietet'], ['own_use', 'Eigennutzung'], ['vacant', 'Leerstand']]);
    const toggle = page.root.querySelector('[data-gaps]');
    toggle.setAttribute('aria-pressed', String(!!filter.gaps));
    toggle.addEventListener('click', () => { filter.gaps = filter.gaps ? '' : '1'; toggle.setAttribute('aria-pressed', String(!!filter.gaps)); load('units').catch(fail); });
  }

  async function load(view) {
    const mine = ++ticket;
    const wait = () => { if (page.table) page.table.setLoading(true); else page.contentEl.innerHTML = AppShell.skeleton('cards'); };
    try {
      const data = await PropUI.slow(wait, view === 'units' ? PropApi.overview(filter) : view === 'buildings' ? PropApi.portfolio() : view === 'archive' ? PropArchive.load() : PropApi.suggestions());
      if (mine !== ticket || shown !== view) return;
      items = view === 'units' ? data.items : [];
      if (view === 'units') page.table.setRows(items);
      else ({ buildings: PropPlace, suggestions: PropSuggest, archive: PropArchive })[view].view(page.contentEl, data, () => load(view));
    } catch (e) {
      if (mine !== ticket) return;
      if (page.table) page.table.setRows([]); else page.contentEl.innerHTML = `<div class="pr-grid"><p class="pr-warn">${esc(e.message)}</p></div>`;
      fail(e);
    }
  }

  function drawer(view, title, i, stay) {
    const options = { title: esc(title), label: title, storageKey: 'properties-detail', body: '<p class="pr-muted" data-wait>Lädt …</p>', position: i >= 0 ? `${i + 1} von ${items.length}` : '',
      prev: i > 0 ? () => stay(items[i - 1]) : null, next: i >= 0 && i < items.length - 1 ? () => stay(items[i + 1]) : null, onClose: () => { if (/^\/[up]\//.test(path())) go(`${BASE}/${view}`); } };
    if (BHSideDrawer.isOpen()) BHSideDrawer.update(options); else BHSideDrawer.open(options);
    return document.querySelector('.bh-sd-body');
  }

  async function detail(kind, number) {
    const view = kind === 'u' ? 'units' : 'buildings';
    const i = kind === 'u' ? items.findIndex((x) => x.number === number) : -1;
    const mine = ++opened;
    const root = drawer(view, number, i, (x) => go(`${BASE}/u/${x.number}`));
    const ctx = { tab, alive: () => mine === opened && root.isConnected, onChange: () => load(view),
      setTab: (t) => { tab = t; history.replaceState(null, '', `${BASE}/u/${number}?tab=${t}`); },
      onData: (d) => {
        root.querySelector('[data-wait]')?.remove();
        const name = kind === 'u' ? `${d.building.title}, ${d.unit.unit_no}` : d.record.title;
        const head = document.getElementById('bh-sd-title'); if (head) head.textContent = name;
        AppShell.crumbs([['BH Immobilien', `${BASE}/`], [VIEWS[view], `${BASE}/${view}`], [name]]);
      } };
    await (kind === 'u' ? PropPanel.unit(root, number, ctx) : PropPlace.panel(root, number, ctx));
  }

  async function route() {
    const p = path().replace(/\/$/, '') || '/';
    const [, kind, number] = /^\/([up])\/([A-Z]+-\d+)$/i.exec(p) || [];
    const view = kind === 'u' ? 'units' : kind === 'p' ? 'buildings' : VIEWS[p.slice(1)] ? p.slice(1) : 'units';
    tab = new URLSearchParams(location.search).get('tab') || (kind ? tab : 'unit');
    sidebar(view);
    if (!me) me = await PropUI.slow(() => AppShell.loading(host, VIEWS[view]), PropApi.me());
    Navbar.render('home', me);
    const fresh = shown !== view || !host.contains(page?.root);
    if (fresh) build(view);
    if (kind) { if (fresh) await load(view); await detail(kind, number.toUpperCase()); return; }
    AppShell.crumbs([['BH Immobilien', `${BASE}/`], [VIEWS[view]]]);
    opened += 1;
    BHSideDrawer.close({ silent: true });
    await load(view);
  }

  const fail = (e) => Toast.show(e.message || 'Fehler beim Laden', 'error');
  const go = (href) => { history.pushState(null, '', href); route().catch(fail); };
  AppShell.links(`${BASE}/`, go);
  window.addEventListener('popstate', () => route().catch(fail));
  Navbar.render('home', null);
  route().catch(fail);
})();
