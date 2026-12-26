'use strict';
/**
 * The one description of the modules and their pages. Tabs of the navbar, sidebar, phone menu, breadcrumb and the page routes of
 * the server all read it. A module's tab opens its first page. icon: a key of BHAppShell.ICONS; counter: what is counted beside it.
 */
(() => {
  const page = (id, title, icon, more = {}) => ({ id, title, icon, path: `/${id}`, ...more });
  const MODULES = [
    { id: 'estate', title: 'Immobilien', pages: [page('units', 'Einheiten', 'home'), page('buildings', 'Gebäude', 'building'), page('archive', 'Archiv', 'folder')] },
    { id: 'letting', title: 'Vermietung', pages: [page('agreements', 'Mietverhältnisse', 'users'), page('deposits', 'Kautionen', 'euro'), page('rent-adjustments', 'Mietanpassungen', 'euro'), page('rent-steps', 'Staffel-Erinnerung', 'calendar')] },
    { id: 'ledger', title: 'Mieterkonten', pages: [page('ledger', 'Alle Mieterkonten', 'book'), page('assign', 'Zuzuordnen', 'inbox', { path: '/ledger/payments', counter: 'assign' })] },
    { id: 'utility', title: 'Nebenkosten', pages: [page('statements', 'Abrechnungen', 'calendar'), page('repairs', 'Reparaturen', 'page')] },
    { id: 'money', title: 'Zahlungen', pages: [page('payments', 'Laufende Zahlungen', 'euro'), page('contracts', 'Verträge', 'page'), page('accounts', 'Konten', 'grid'),
      page('suggestions', 'Aus Finanzen übernehmen', 'inbox', { counter: 'suggestions' })] },
  ];
  const PAGES = MODULES.flatMap((m) => m.pages);
  const pageOf = (id) => PAGES.find((p) => p.id === id) || null;
  const moduleOf = (id) => MODULES.find((m) => m.pages.some((p) => p.id === id)) || null;

  const api = { MODULES, PAGES, pageOf, moduleOf };
  if (typeof module !== 'undefined') module.exports = api; else window.PropModules = api;
})();
