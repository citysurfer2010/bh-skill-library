'use strict';
/**
 * Kontakte (21.12.2026)
 *   /                 all contacts · /companies · /people · /archive
 *   /c/<C000001>      the same list with the contact in the side panel
 *   /suggestions      who finance knows (payees, bank counterparties) and is not yet a contact: confirm or dismiss
 */
(async () => {
  const esc = AppShell.esc;
  const BASE = '/contacts';
  const host = document.getElementById('page-host');
  const path = () => location.pathname.slice(BASE.length) || '/';
  const VIEWS = { '/': ['all', 'Alle Kontakte'], '/companies': ['company', 'Firmen'], '/people': ['person', 'Personen'], '/archive': ['archive', 'Archiv'] };
  const euro = (c) => `${(c / 100).toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} €`;
  let me = null; let meta = null; let page = null; let pageKey = ''; let rows = []; let counts = {}; let openCount = 0;

  function sidebar(active) {
    ModuleSidebar.show({ title: 'Kontakte', active, storageKey: 'contacts-sidebar-collapsed', items: [
      { id: 'all', label: 'Alle Kontakte', href: `${BASE}/`, icon: 'list', count: counts.all },
      { id: 'company', label: 'Firmen', href: `${BASE}/companies`, icon: 'list', count: counts.company },
      { id: 'person', label: 'Personen', href: `${BASE}/people`, icon: 'list', count: counts.person },
      { id: 'suggestions', label: 'Vorschläge', href: `${BASE}/suggestions`, icon: 'plus', count: openCount },
      { id: 'archive', label: 'Archiv', href: `${BASE}/archive`, icon: 'list' },
    ] });
  }
  const roleText = (r) => r.roles.map((x) => meta.roles[x] || x).join(', ');

  async function newContact() {
    BHModal.open({ title: 'Neuer Kontakt', submitLabel: 'Anlegen',
      body: `<div class="ct-field"><span class="bh-label" id="nc-type-label">Art</span><div id="nc-type" data-bh-select data-label="Art" data-value="company"
          data-options="${esc(JSON.stringify([{ value: 'company', label: 'Firma' }, { value: 'person', label: 'Person' }]))}"></div></div>
        <div class="ct-field" data-for="company"><label class="bh-label" for="nc-name">Firmenname</label><input id="nc-name" class="bh-input" autocomplete="off"></div>
        <div class="ct-grid" data-for="person" hidden><div class="ct-field"><label class="bh-label" for="nc-first">Vorname</label><input id="nc-first" class="bh-input" autocomplete="off"></div>
          <div class="ct-field"><label class="bh-label" for="nc-last">Nachname</label><input id="nc-last" class="bh-input" autocomplete="off"></div></div>`,
      onOpen: (root) => {
        BHSelectCore.mountAll(root);
        root.querySelector('#nc-type').addEventListener('change', (e) => root.querySelectorAll('[data-for]').forEach((el) => { el.hidden = el.dataset.for !== e.target.value; }));
      },
      onSubmit: async (form) => {
        const root = form.closest('dialog') || form; const type = root.querySelector('#nc-type').value || 'company';
        const v = (id) => root.querySelector(id).value.trim();
        const c = await ContactsApi.create(type === 'person' ? { type, first_name: v('#nc-first'), last_name: v('#nc-last') } : { type, name: v('#nc-name') });
        Toast.success(`${c.number} angelegt`); page = null; go(`${BASE}/c/${c.number}`);
      } });
  }

  async function list(view, number) {
    const [kind, title] = VIEWS[view] || VIEWS['/'];
    AppShell.crumbs([['Kontakte', `${BASE}/`]].concat(kind !== 'all' ? [[title]] : []));
    if (!page || pageKey !== view || !host.contains(page.root)) {
      pageKey = view;
      const kpis = () => [{ key: 'all', label: 'Alle', value: counts.all ?? '–' }, { key: 'company', label: 'Firmen', value: counts.company ?? '–' }, { key: 'person', label: 'Personen', value: counts.person ?? '–' }];
      page = BHListPage.render(host, { kpis: kpis(), kpiActive: kind, onKpi: (k) => go(`${BASE}${k === 'all' ? '/' : k === 'company' ? '/companies' : '/people'}`), title, sub: 'Personen und Firmen mit fester Nummer, für Dokumente, Verträge und Zahlungen.', search: { placeholder: 'Name, Nummer, Ort, IBAN …' },
        topActions: [{ label: 'Neuer Kontakt', primary: true, icon: 'plus', onClick: newContact }], countLabel: ['Kontakt', 'Kontakte'],
        table: { storageKey: 'contacts-list', rowHref: (r) => `${BASE}/c/${r.number}${view === '/' ? '' : `?from=${view.slice(1)}`}`, emptyMessage: 'Keine Kontakte. Vorschläge aus den Finanzen gibt es unter „Vorschläge“.',
          columns: [{ key: 'name', label: 'Name', width: 280, render: (r) => esc(r.name) },
            { key: 'number', label: 'Nummer', width: 110 }, { key: 'type', label: 'Art', width: 100, render: (r) => (r.type === 'person' ? 'Person' : 'Firma') },
            { key: 'roles', label: 'Rollen', render: (r) => esc(roleText(r)), sortValue: roleText }, { key: 'city', label: 'Ort', width: 160 },
            { key: 'reach', label: 'Erreichbar', render: (r) => esc(r.phone || r.mobile || r.email || ''), sortValue: (r) => r.phone || r.email }] } });
      page.table.setLoading(true);
      const data = await ContactsApi.list(kind === 'archive' ? { archived: '1' } : kind === 'all' ? {} : { type: kind });
      rows = data.items; counts = data.counts; page.table.setRows(rows); page.setKpis(kind === 'archive' ? [] : kpis(), kind); sidebar(kind);
    } else sidebar(kind);
    if (number) return detail(number);
    if (BHSideDrawer.isOpen()) BHSideDrawer.close({ silent: true });
    return undefined;
  }

  async function detail(number) {
    const c = await ContactsApi.get(number);
    const i = rows.findIndex((r) => r.number === c.number);
    const back = new URLSearchParams(location.search).get('from');
    const listHref = back && VIEWS[`/${back}`] ? `${BASE}/${back}` : `${BASE}/`;
    const stay = (n) => `${BASE}/c/${n}${back ? `?from=${back}` : ''}`;
    const o = { title: esc(c.name), storageKey: 'contacts-detail', position: i >= 0 ? `${i + 1} von ${rows.length}` : '', body: ContactForm.html(c, meta),
      prev: i > 0 ? () => go(stay(rows[i - 1].number)) : null, next: i >= 0 && i < rows.length - 1 ? () => go(stay(rows[i + 1].number)) : null,
      onClose: () => { if (path().startsWith('/c/')) go(listHref); } };
    if (BHSideDrawer.isOpen()) BHSideDrawer.update(o); else BHSideDrawer.open(o);
    AppShell.crumbs([['Kontakte', listHref], [c.name]]);
    const body = document.querySelector('.bh-sd-body');
    await ContactForm.bind(body, c, meta, (next, redraw) => {
      const k = rows.findIndex((r) => r.id === next.id); if (k >= 0) rows[k] = next; page.table.setRows(rows);
      if (redraw || next.links.length !== c.links.length) detail(next.number); else Object.assign(c, next);
    });
  }

  async function suggestionsView() {
    page = null; sidebar('suggestions'); AppShell.crumbs([['Kontakte', `${BASE}/`], ['Vorschläge']]);
    const sp = BHListPage.render(host, { title: 'Vorschläge', sub: 'Wen die Finanzen kennen (Zahlungsempfänger, Kontobuchungen) und noch kein Kontakt ist. Auswählen, dann übernehmen oder verwerfen.',
      search: { placeholder: 'Vorschläge suchen …' }, countLabel: ['Vorschlag', 'Vorschläge'],
      topActions: [{ label: 'Aus den Finanzen holen', primary: true, onClick: async () => { try { const r = await ContactsApi.refresh(); Toast.success(`${r.open} offene Vorschläge`); load(); } catch (e) { Toast.error(e.message); } } }],
      table: { storageKey: 'contacts-suggestions', selectable: true, emptyMessage: 'Keine offenen Vorschläge. „Aus den Finanzen holen“ sucht neue.',
        columns: [{ key: 'name', label: 'Name', width: 300 }, { key: 'type', label: 'Vermutlich', width: 120, render: (r) => (r.type === 'person' ? 'Person' : 'Firma') },
          { key: 'sources', label: 'Quelle', width: 170, render: (r) => esc(r.sources.split(',').map((s) => (s === 'bank' ? 'Kontobuchungen' : 'Zahlungen')).join(', ')) },
          { key: 'hits', label: 'Vorgänge', width: 110, align: 'right' }, { key: 'total_cents', label: 'Summe', width: 130, align: 'right', render: (r) => esc(euro(r.total_cents)) },
          { key: 'last_on', label: 'Zuletzt', width: 120, render: (r) => esc(r.last_on ? new Date(r.last_on).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '') }],
        bulkActions: [
          { id: 'take', label: 'Übernehmen', onClick: (sel, t) => run(sel, t, (r) => ContactsApi.accept(r.id), 'übernommen') },
          { id: 'company', label: 'Als Firma übernehmen', onClick: (sel, t) => run(sel, t, (r) => ContactsApi.accept(r.id, { type: 'company' }), 'übernommen') },
          { id: 'person', label: 'Als Person übernehmen', onClick: (sel, t) => run(sel, t, (r) => ContactsApi.accept(r.id, { type: 'person' }), 'übernommen') },
          { id: 'drop', label: 'Verwerfen', danger: true, onClick: (sel, t) => BHModal.open({ title: `${sel.length} ${sel.length === 1 ? 'Vorschlag' : 'Vorschläge'} verwerfen?`, danger: true, submitLabel: 'Verwerfen',
            body: '<p>Verworfene Namen werden nicht wieder vorgeschlagen.</p>', onSubmit: () => run(sel, t, (r) => ContactsApi.dismiss(r.id), 'verworfen') }) }] } });
    async function run(sel, t, fn, word) {
      let ok = 0; for (const r of sel) { try { await fn(r); ok += 1; } catch (e) { Toast.error(`${r.name}: ${e.message}`); } }
      t.clearSelection(); Toast.success(`${ok} ${word}`); load();
    }
    async function load() { sp.table.setLoading(true); const d = await ContactsApi.suggestions(); openCount = d.items.length; sp.table.setRows(d.items); sidebar('suggestions'); }
    await load();
  }

  async function route() {
    if (!me) AppShell.loading(host, 'Kontakte');
    me = me || await ContactsApi.me();
    if (me.role !== 'admin') { AppShell.render(host, '<header class="app-topbar"><div><h1>Kein Zugang</h1><div class="sub">Die Kontakte sind nur für Admins.</div></div></header>'); return undefined; }
    meta = meta || await ContactsApi.meta();
    if (!route.counted) { // sidebar numbers, whichever page is opened first
      route.counted = true;
      const [all, sug] = await Promise.all([ContactsApi.list(), ContactsApi.suggestions().catch(() => ({ items: [] }))]);
      counts = all.counts; openCount = sug.items.length;
    }
    const p = path().replace(/\/$/, '') || '/';
    if (p === '/suggestions') return suggestionsView();
    const m = p.match(/^\/c\/(C\d{6})$/i);
    if (m) { const from = new URLSearchParams(location.search).get('from'); return list(from && VIEWS[`/${from}`] ? `/${from}` : '/', m[1].toUpperCase()); }
    return list(VIEWS[p] ? p : '/');
  }
  const go = (href) => { history.pushState(null, '', href); route().catch((e) => Toast.error(e.message || 'Fehler beim Laden')); };
  AppShell.links(`${BASE}/`, go);
  window.addEventListener('popstate', () => route().catch((e) => Toast.error(e.message || 'Fehler beim Laden')));
  try {
    Navbar.render('home', null);
    const pending = route();
    Navbar.render('home', await ContactsApi.me());
    await pending;
  } catch (e) { Toast.error(e.message || 'Fehler beim Laden'); }
})();
