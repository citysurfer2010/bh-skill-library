'use strict';
/**
 * DMS (21.12.2026)
 *   /                 all documents · /review those waiting for a person · /c/<main> one main category
 *   /d/<D000001>      the same list with the document in the side panel (Drive preview + metadata)
 *   /properties       every flat and building with its documents · /p/<kind:ref> everything about one flat or building (API ?link=unit:<unit_key>)
 *   /settings         inbox folder „DMS Eingang“, archive and property folders, run now
 *   /settings/names   templates for title and file name (names-view.js)
 */
(async () => {
  const esc = AppShell.esc;
  const BASE = '/dms';
  const host = document.getElementById('page-host');
  const path = () => location.pathname.slice(BASE.length) || '/';
  const { money, date } = DocForm;
  let me = null; let meta = null; let page = null; let pageKey = ''; let rows = []; let counts = { main: {} }; let loaded = false;

  let props = [];
  const viewOf = (p) => (p === '/imports' ? { key: 'imports', title: 'Übernahme', filter: { status: 'new' }, imports: true }
    : p === '/review' ? { key: 'review', title: 'Zu prüfen', filter: { status: 'review,error' } }
    : p.startsWith('/p/') ? (() => { const k = decodeURIComponent(p.slice(3)); return { key: `p:${k}`, title: props.find((x) => x.key === k)?.label || 'Wohnung', filter: { link: k }, property: true }; })()
    : p.startsWith('/c/') ? { key: p.slice(3), title: meta.tree.find((m) => m.code === p.slice(3))?.label || 'Kategorie', filter: { main: p.slice(3) } }
      : { key: 'all', title: 'Alle Dokumente', filter: {} });
  const hrefOf = (key) => (key === 'all' ? `${BASE}/` : key === 'review' || key === 'imports' ? `${BASE}/${key}` : key.startsWith('p:') ? `${BASE}/p/${encodeURIComponent(key.slice(2))}` : `${BASE}/c/${key}`);

  function sidebar(active) {
    ModuleSidebar.show({ title: 'DMS', active, storageKey: 'dms-sidebar-collapsed', items: [
      { id: 'all', label: 'Alle Dokumente', href: `${BASE}/`, icon: 'list', count: counts.all },
      { id: 'review', label: 'Zu prüfen', href: `${BASE}/review`, icon: 'list', count: (counts.review || 0) + (counts.error || 0) },
      ...(counts.pending ? [{ id: 'imports', label: 'Übernahme', href: `${BASE}/imports`, icon: 'list', count: counts.pending }] : []),
      { id: 'properties', label: 'Nach Immobilie', href: `${BASE}/properties`, icon: 'list', count: props.length },
      ...meta.tree.filter((m) => counts.main[m.code]).map((m) => ({ id: m.code, label: m.label, href: `${BASE}/c/${m.code}`, icon: 'list', count: counts.main[m.code] })),
      { id: 'settings', label: 'Einstellungen', href: `${BASE}/settings`, icon: 'settings' },
      { id: 'names', label: 'Bezeichnungen', href: `${BASE}/settings/names`, icon: 'settings' },
    ] });
  }
  const badge = (r) => (r.in_progress ? '<span class="dm-badge is-new">In Arbeit</span>' : `<span class="dm-badge is-${esc(r.status)}">${esc({ filed: 'Abgelegt', review: 'Zu prüfen', error: 'Fehler', new: 'Neu' }[r.status])}</span>`);
  const catText = (r) => [r.main_label, r.type_label].filter(Boolean).join(' · ');
  const lock = (r) => (r.confidential ? ' <span class="dm-badge">Vertraulich</span>' : '');

  // tiles follow the filter: on the page of one flat or category they count its documents, not all of them
  function kpisOf(view) {
    const open = (r) => r.status === 'review' || (r.status === 'error' && !r.in_progress);
    return view.filter.link || view.filter.main ? [{ key: 'all', label: 'Dokumente', value: loaded ? rows.length : '–' }, { key: 'review', label: 'Zu prüfen', value: loaded ? rows.filter(open).length : '–' }]
      : [{ key: 'all', label: 'Dokumente', value: counts.all ?? '–' }, { key: 'review', label: 'Zu prüfen', value: (counts.review || 0) + (counts.error || 0) }];
  }

  async function list(view, number) {
    AppShell.crumbs([['DMS', `${BASE}/`]].concat(view.property ? [['Nach Immobilie', `${BASE}/properties`]] : []).concat(view.key !== 'all' ? [[view.title]] : []));
    host.dataset.view = view.imports ? 'imports' : 'list'; // phone columns differ (components.css)
    if (!page || pageKey !== view.key || !host.contains(page.root)) {
      pageKey = view.key;
      loaded = false; const kpis = () => kpisOf(view);
      const reload = () => { page = null; route().catch((e) => Toast.error(e.message)); };
      page = BHListPage.render(host, view.imports ? DmsImports.options({ base: BASE, catText, reload, job: (await DmsApi.req('GET', '/api/imports')).job }) : { kpis: kpis(), kpiActive: view.key, onKpi: (k) => go(hrefOf(k)), title: view.title,
        sub: 'Jedes Dokument mit Nummer, Dokumentart, Bezügen und Link in Drive. Neues kommt per Upload oder über den Ordner „DMS Eingang“.', search: { placeholder: 'Titel, Absender, Nummer, Text …' },
        topActions: [{ label: 'Hochladen', primary: true, onClick: () => DmsUpload.pick(false) }, { label: 'Eingang jetzt prüfen', onClick: runNow }], countLabel: ['Dokument', 'Dokumente'],
        table: { storageKey: 'dms-list', rowHref: (r) => `${BASE}/d/${r.number}${view.key === 'all' ? '' : `?from=${encodeURIComponent(view.key)}`}`,
          emptyMessage: view.key === 'review' ? 'Nichts zu prüfen.' : 'Noch keine Dokumente. Dateien hochladen oder in den Ordner „DMS Eingang“ legen.',
          // Phone: components.css hides every column but 1 (Dokument) and 5 (Betrag); keep in step when columns change.
          columns: [{ key: 'title', label: 'Dokument', width: 320, render: (r) => `<strong>${esc(r.title || r.file_name)}</strong>${lock(r)}<div class="dm-sub">${esc([r.number, r.place_labels, ['mail', 'upload'].includes(r.channel) && r.channel_label].filter(Boolean).join(' · '))}</div><div class="dm-sub dm-phone">${esc([r.type_label, r.sender_name, date(r.doc_date || r.received_at)].filter(Boolean).join(' · '))}${r.status !== 'filed' ? ` ${badge(r)}` : ''}</div>`, sortValue: (r) => r.title || r.file_name },
            { key: 'sender_name', label: 'Absender', width: 200 }, { key: 'type_label', label: 'Dokumentart', width: 240, render: (r) => (catText(r) ? `${esc(r.type_label || 'Art offen')}<div class="dm-sub">${esc(r.main_label)}</div>` : '<span class="dm-sub">Nicht eingeordnet</span>'), sortValue: catText },
            { key: 'doc_date', label: 'Datum', width: 110, render: (r) => esc(date(r.doc_date || r.received_at)), sortValue: (r) => r.doc_date || r.received_at },
            { key: 'gross_cents', label: 'Betrag', width: 120, align: 'right', render: (r) => (r.gross_cents == null ? '' : `${esc(money(r.gross_cents))} €`) },
            { key: 'status', label: 'Stand', width: 120, render: badge }] } });
      if (!view.imports) DmsUpload.mount(page.root, { onChange: () => refreshRows(view) });
      page.table.setLoading(true);
      const data = await DmsApi.list(view.filter); DmsAiNotice.show(page.root, data.ai);
      rows = view.imports ? data.items.filter((r) => r.channel === 'import') : data.items; counts = data.counts; loaded = true; page.table.setRows(rows); if (!view.imports) page.setKpis(kpis(), view.key);
    }
    sidebar(view.property ? 'properties' : view.key);
    if (number) return detail(number, view);
    if (BHSideDrawer.isOpen()) BHSideDrawer.close({ silent: true });
    return undefined;
  }

  async function detail(number, view) {
    const d = await DmsApi.get(number);
    const i = rows.findIndex((r) => r.number === d.number);
    const from = view.key === 'all' ? '' : `?from=${encodeURIComponent(view.key)}`;
    const stay = (n) => `${BASE}/d/${n}${from}`;
    const o = { title: esc(d.title || d.file_name), storageKey: 'dms-detail', position: i >= 0 ? `${i + 1} von ${rows.length}` : '', body: DocForm.html(d, meta),
      prev: i > 0 ? () => go(stay(rows[i - 1].number)) : null, next: i >= 0 && i < rows.length - 1 ? () => go(stay(rows[i + 1].number)) : null,
      onClose: () => { if (path().startsWith('/d/')) go(hrefOf(view.key)); } };
    if (BHSideDrawer.isOpen()) BHSideDrawer.update(o); else BHSideDrawer.open(o);
    AppShell.crumbs([['DMS', hrefOf(view.key)], [d.number]]);
    await DocForm.bind(document.querySelector('.bh-sd-body'), d, meta, (next, redraw) => {
      const k = rows.findIndex((r) => r.id === next.id); if (k >= 0) { rows[k] = { ...rows[k], ...next }; page.table.setRows(rows); }
      if (redraw) { refreshProps(view); detail(next.number, view); } else Object.assign(d, next);
    }, me.email);
  }

  /** A file arrived or was filed in the background (upload): the rows and counts of the open list follow, an open panel stays */
  async function refreshRows(view) {
    if (!page || view.imports || pageKey !== view.key || !host.contains(page.root)) return;
    const data = await DmsApi.list(view.filter).catch(() => null); if (!data || !page) return;
    DmsAiNotice.show(page.root, data.ai);
    rows = data.items; counts = data.counts; loaded = true; page.table.setRows(rows); page.setKpis(kpisOf(view), view.key); sidebar(view.property ? 'properties' : view.key);
  }

  /** The flats and buildings change with references: list and sidebar count follow */
  async function refreshProps(view) { props = (await DmsApi.properties()).items; sidebar(view.property ? 'properties' : view.key); }

  async function runNow() {
    try {
      const r = await DmsApi.run();
      const parts = [r.filed && `${r.filed} abgelegt`, r.review && `${r.review} zu prüfen`, r.error && `${r.error} mit Fehler`, r.waiting && `${r.waiting} warten auf die KI`].filter(Boolean);
      if (r.problem && !parts.length) Toast.error(r.problem); else Toast.success(parts.join(', ') || 'Nichts Neues im Eingang');
      page = null; route.counted = false; await route();
    } catch (e) { Toast.error(e.message); }
  }

  async function propertiesView() {
    page = null; host.dataset.view = 'other'; sidebar('properties'); AppShell.crumbs([['DMS', `${BASE}/`], ['Nach Immobilie']]);
    const pp = BHListPage.render(host, { title: 'Nach Immobilie', sub: 'Jede Wohnung und jedes Gebäude mit allen Dokumenten dazu. Der Bezug kommt aus dem Dokument oder wird im Panel gesetzt.',
      search: { placeholder: 'Immobilie suchen …' }, countLabel: ['Immobilie', 'Immobilien'],
      table: { storageKey: 'dms-properties', rowHref: (r) => `${BASE}/p/${encodeURIComponent(r.key)}`, emptyMessage: 'Noch keine Dokumente einer Wohnung zugeordnet.',
        columns: [{ key: 'label', label: 'Immobilie', width: 420 }, { key: 'n', label: 'Dokumente', width: 120, align: 'right' },
          { key: 'last', label: 'Zuletzt', width: 130, render: (r) => esc(date(r.last)) }] } });
    pp.table.setLoading(true); props = (await DmsApi.properties()).items; pp.table.setRows(props); sidebar('properties');
  }

  async function settingsView() {
    page = null; host.dataset.view = 'other'; sidebar('settings'); AppShell.crumbs([['DMS', `${BASE}/`], ['Einstellungen']]);
    const w = await DmsApi.watch();
    const last = w.lastRun ? `Zuletzt geprüft ${new Date(w.lastRun).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : 'Noch nicht geprüft';
    const link = (id) => (id ? `<a href="https://drive.google.com/drive/folders/${esc(id)}" target="_blank" rel="noopener">In Drive öffnen</a>` : '');
    AppShell.render(host, `<header class="app-topbar"><div><h1>Einstellungen</h1><div class="sub">Wo neue Dokumente ankommen und wohin sie abgelegt werden.</div></div></header>
      <div class="dm-settings">
        <section class="dm-group"><h3 class="dm-group-title">Eingang</h3>
          <div class="dm-field"><label class="bh-label" for="dm-inbox">Ordner „DMS Eingang“ (Link oder ID)</label><input id="dm-inbox" class="bh-input" value="${esc(w.inboxId || '')}" autocomplete="off"></div>
          <p class="dm-hint">${w.inboxName ? `${esc(w.inboxName)} · ${link(w.inboxId)} · ` : ''}${esc(last)}</p>
          <div class="dm-field"><span class="bh-label">Automatisch prüfen</span><div id="dm-active" data-bh-select data-label="Automatisch prüfen" data-value="${w.active ? 'on' : 'off'}"
            data-options="${esc(JSON.stringify([{ value: 'on', label: 'Alle 10 Minuten (06 bis 23 Uhr)' }, { value: 'off', label: 'Aus, nur „Jetzt prüfen“' }]))}"></div></div></section>
        <section class="dm-group"><h3 class="dm-group-title">Ablage</h3>
          <div class="dm-field"><label class="bh-label" for="dm-archive">Ordner für „DMS Ablage“ (leer = Hauptordner in Drive)</label><input id="dm-archive" class="bh-input" value="${esc(w.archiveId || '')}" autocomplete="off"></div>
          <p class="dm-hint">Immobilien-Dokumente gehen in den Ordner der Immobilie. Wurzelordner: ${w.propertyRoots.length ? w.propertyRoots.map((r) => esc(r.label || r.id)).join(', ') : 'keine'}.</p></section>
        <div class="dm-actions"><button type="button" class="bh-btn" data-run>Eingang jetzt prüfen</button><button type="button" class="bh-btn bh-btn-primary" data-save>Speichern</button></div>
      </div>`);
    BHSelectCore.mountAll(host);
    host.querySelector('[data-save]').addEventListener('click', async () => {
      try { await DmsApi.setWatch({ inbox: host.querySelector('#dm-inbox').value, archive: host.querySelector('#dm-archive').value, active: host.querySelector('#dm-active').value === 'on' }); Toast.success('Gespeichert'); settingsView(); } catch (e) { Toast.error(e.message); }
    });
    host.querySelector('[data-run]').addEventListener('click', runNow);
  }

  async function namesView() {
    page = null; host.dataset.view = 'other'; sidebar('names'); AppShell.crumbs([['DMS', `${BASE}/`], ['Einstellungen', `${BASE}/settings`], ['Bezeichnungen']]);
    AppShell.loading(host, 'Bezeichnungen', 'form');
    await NamesView.render(host);
  }

  async function route() {
    if (!me) AppShell.loading(host, 'DMS');
    me = me || await DmsApi.me();
    if (me.role !== 'admin') { AppShell.render(host, '<header class="app-topbar"><div><h1>Kein Zugang</h1><div class="sub">Das DMS ist nur für Admins.</div></div></header>'); return undefined; }
    meta = meta || await DmsApi.meta();
    if (!route.counted) { route.counted = true; [counts, props] = await Promise.all([DmsApi.list().then((r) => r.counts), DmsApi.properties().then((r) => r.items)]); }
    const p = path().replace(/\/$/, '') || '/';
    if (p === '/settings') return settingsView();
    if (p === '/settings/names') return namesView();
    if (p === '/properties') return propertiesView();
    const m = p.match(/^\/d\/(D\d{6})$/i);
    if (m) { const from = new URLSearchParams(location.search).get('from'); return list(viewOf(from ? (from === 'review' || from === 'imports' ? `/${from}` : from.startsWith('p:') ? `/p/${encodeURIComponent(from.slice(2))}` : `/c/${from}`) : '/'), m[1].toUpperCase()); }
    return list(viewOf(p));
  }
  const go = (href) => { history.pushState(null, '', href); route().catch((e) => Toast.error(e.message || 'Fehler beim Laden')); };
  AppShell.links(`${BASE}/`, go);
  window.addEventListener('popstate', () => route().catch((e) => Toast.error(e.message || 'Fehler beim Laden')));
  try {
    Navbar.render('home', null);
    const pending = route();
    Navbar.render('home', await DmsApi.me());
    await pending;
  } catch (e) { Toast.error(e.message || 'Fehler beim Laden'); }
})();
