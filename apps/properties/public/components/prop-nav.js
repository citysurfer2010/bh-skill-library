'use strict';
/**
 * Navigation of the page, read from components/modules.js: sidebar and phone menu with their counters, breadcrumb and the
 * active tab. listUrl(view) is the address of a page with its remembered filter.
 */
window.PropNav = (() => {
  const BASE = '/properties';
  const counts = { suggestions: 0, assign: 0 };

  function create(listUrl) {
    let active = 'units';
    /** The pages of every module for the phone menu, those of the shown one in the sidebar (none for a single page). */
    function sidebar(view) {
      active = view;
      const itemsOf = (m) => m.pages.map((p) => ({ id: p.id, label: p.title, href: listUrl(p.id), icon: p.icon, count: (p.counter && counts[p.counter]) || '' }));
      PropModules.MODULES.forEach((m) => Navbar.pages(m.id, itemsOf(m)));
      const own = PropModules.moduleOf(view);
      ModuleSidebar.show({ title: own.title, active: view, storageKey: 'properties-sidebar-collapsed', items: own.pages.length > 1 ? itemsOf(own) : [] });
    }
    const draw = (me) => Navbar.render(PropModules.moduleOf(active).id, me);
    /** BH Immobilien › module › page (› record) */
    function crumbs(view, record = '') {
      const own = PropModules.moduleOf(view); const title = PropModules.pageOf(view).title;
      AppShell.crumbs([['BH Immobilien', `${BASE}/`], [own.title, `${BASE}${own.pages[0].path}`], ...(record ? [[title, listUrl(view)], [record]] : [[title]])]);
    }
    /** Only when something is open; another app being away is no reason for a message here. */
    async function count() {
      const total = (text) => Number(String(text || '').split(' von ')[1]) || 0;
      const before = `${counts.suggestions} ${counts.assign}`;
      await Promise.all([
        PropApi.suggestions().then((s) => { counts.suggestions = total(s.units_shown) + total(s.contracts_shown); }, () => {}),
        PropLedgerApi.payments({ limit: 1 }).then((p) => { counts.assign = p.total; }, () => {}),
      ]);
      if (before !== `${counts.suggestions} ${counts.assign}`) sidebar(active);
    }
    return { sidebar, draw, crumbs, count };
  }

  return { create };
})();
