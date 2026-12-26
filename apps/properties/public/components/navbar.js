'use strict';
/**
 * BH Immobilien: frame settings. The frame itself is bh-app-shell.js.
 *   Navbar.render(activeTab, me)  first call builds the frame, later ones update tab and user
 *   Navbar.shell()                 the BHAppShell instance (setCrumbs, setSidebar, setActiveTab, main)
 * Page buttons never belong in the navbar, but in the page header.
 */
(function () {
  // One tab per module (components/modules.js). `id` is the value for Navbar.render(); `items` are its pages in the phone menu.
  var TABS = window.PropModules.MODULES.map(function (m) {
    return { id: m.id, href: '/properties' + m.pages[0].path, label: m.title, items: [] };
  });
  var shell = null;

  function get() {
    if (shell || !window.BHAppShell) return shell;
    shell = window.BHAppShell.mount({
      root: document.getElementById('app-root') || document.body,
      // Navbar = "[BH tile] app name"; scripts/make-app-icons.mjs generates the icon.
      app: { name: 'BH Immobilien', href: '/properties/',
        logo: '<img class="bhs-brand" src="/properties/branding/nav-icon.svg?v=3" width="24" height="24" alt="">' },
      tabs: TABS,
    });
    return shell;
  }

  function render(activeTab, me) {
    var s = get();
    if (!s) return;
    s.setActiveTab(activeTab);
    if (me) s.setUser({ name: me.name, email: me.email, role: me.role });
  }

  /** The pages of a module as the phone menu lists them; shown with the next setSidebar. */
  function pages(moduleId, items) {
    TABS.filter(function (t) { return t.id === moduleId; }).forEach(function (t) { t.items = items; });
  }

  window.Navbar = { render: render, shell: get, pages: pages };
})();
