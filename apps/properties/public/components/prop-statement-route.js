'use strict';
/**
 * The addresses of the statement dialog and what stands behind it: /statements/NK-… or /statements/RA-…/<year>.
 * app: { path(), go(href, replace?), items(), shown(), listUrl(), behind(year), reload() }
 *   behind(year) builds the list of the year when nothing is there yet (opened by a link).
 */
window.PropStatementRoute = (() => {
  /** The dialog's addresses; /statements alone is the list. */
  const isDialog = (path) => /^\/statements\/./.test(path);

  function create(app) {
    /** What the arrows walk through: the statements list as it was when the dialog opened. */
    let order = null; let at = -1;
    function neighbors({ agreement, year, number }) {
      if (!order) return {};
      const i = order.findIndex((x) => (number && x.statement === number) || (!x.statement && x.agreement === agreement && String(x.year) === String(year)));
      if (i >= 0) at = i;
      if (at < 0) return {};
      const to = (x) => () => app.go(PropLists.statements.href(x));
      return { position: `${at + 1} von ${order.length}`, prev: at > 0 ? to(order[at - 1]) : null, next: at < order.length - 1 ? to(order[at + 1]) : null };
    }
    /** The next statement of the list that is still to be done, behind the shown one first; null: there is none. */
    function nextOpen() {
      const rest = order && at >= 0 ? [...order.slice(at + 1), ...order.slice(0, at)] : [];
      const found = rest.find((x) => x.state !== 'done' && !x.sent);
      return found ? () => app.go(PropLists.statements.href(found)) : null;
    }
    const context = {
      neighbors, nextOpen,
      // every step is an entry of the history: closing goes back past all of them
      close: () => (history.state?.depth ? history.go(-(1 + (history.state.inner || 0))) : app.go(app.listUrl(), true)),
      /** The list behind follows what was changed; a record in the side panel is drawn again on the way back. */
      changed: async () => { if (!BHSideDrawer.isOpen()) await app.reload(); },
      async background(year) {
        await app.behind(year);
        if (!order && app.shown() === 'statements' && !BHSideDrawer.isOpen()) order = [...app.items()];
      },
    };

    /** The tab of an agreement with a year (addresses of earlier versions) becomes the address of the dialog. */
    function forward() {
      const old = /^\/agreements\/(RA-\d+)$/i.exec(app.path()); const asked = new URLSearchParams(location.search);
      if (old && asked.get('tab') === 'costs' && /^\d{4}$/.test(asked.get('year') || '')) history.replaceState(history.state, '', PropPaths.statement(old[1].toUpperCase(), asked.get('year')));
    }

    const show = () => {
      const p = app.path();
      const [, number] = /^\/statements\/(NK-\d+)$/i.exec(p) || [];
      const [, agreement, year] = /^\/statements\/(RA-\d+)\/(\d{4})$/i.exec(p) || [];
      const target = agreement ? { agreement: agreement.toUpperCase(), year } : { number: (number || p.slice('/statements/'.length)).toUpperCase() };
      return PropStatementModal.show(target, context);
    };
    const leave = () => { PropStatementModal.close(); order = null; at = -1; };

    return { forward, is: () => isDialog(app.path()), show, leave };
  }

  return { create, isDialog };
})();
