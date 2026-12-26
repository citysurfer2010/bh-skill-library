'use strict';
/**
 * The pages /ledger/RA-… and /ledger/payments and their dialogs. The address decides which dialog is open (?modal=…&ref=…),
 * so "back" closes it. app: { go(href, replace?), fail(e), title(name), changed() }
 */
window.PropLedgerRoute = (() => {
  let drawn = ''; let data = null; let modal = null; let dirty = false; let ticket = 0;

  function match(path) {
    if (path === '/ledger/payments') return { view: 'assign' };
    const [, number] = /^\/ledger\/(RA-\d+)$/i.exec(path) || [];
    return number ? { view: 'ledger', number: number.toUpperCase() } : null;
  }

  function closeModal() { const m = modal; modal = null; if (m) m.close(); }
  function leave() { closeModal(); drawn = ''; data = null; ticket += 1; }

  /** What the page shows, without the dialog on top of it. */
  const wanted = () => {
    const q = new URLSearchParams(location.search);
    return { reversed: q.get('reversed') === '1', view: ['done', 'aside'].includes(q.get('view')) ? q.get('view') : 'open', limit: Math.max(100, Number(q.get('limit')) || 100) };
  };
  const keyOf = (at) => `${at.view}:${at.number || ''}:${Object.values(wanted()).join(':')}`;
  const under = (at) => {
    const { view, limit } = wanted();
    const q = new URLSearchParams({ ...(view === 'open' ? {} : { view }), ...(limit > 100 ? { limit } : {}) }).toString();
    return `${location.pathname}${at.view === 'assign' && q ? `?${q}` : ''}`;
  };

  async function render(host, at, app) {
    const mine = ++ticket;
    const { reversed: withReversed, view, limit } = wanted();
    const key = keyOf(at);
    const open = new Set(drawn.startsWith(`${at.view}:${at.number || ''}:`) ? [...host.querySelectorAll('[data-month] > details[open]')].map((d) => d.parentElement.dataset.month) : []);
    const fresh = drawn !== key || !host.querySelector('.ld-page');
    try {
      const loading = () => { if (fresh) host.innerHTML = `<div class="ld-page"><div class="ld-body">${AppShell.skeleton('cards')}</div></div>`; };
      const next = await PropUI.slow(loading, at.view === 'assign' ? PropLedgerApi.payments({ view, limit }) : PropLedgerApi.account(at.number, withReversed ? { include_reversed: 1 } : null));
      if (mine !== ticket) return false;
      data = next; drawn = key; dirty = false;
      const page = { ...app, reload: () => { dirty = true; return show(host, at, app); } };
      if (at.view === 'assign') PropLedgerPayments.draw(host, data, page);
      else PropLedgerPage.draw(host, data, page, { withReversed, open });
      return true;
    } catch (e) {
      if (mine !== ticket) return false;
      drawn = ''; data = null;
      host.innerHTML = `<div class="ld-page"><div class="ld-body">${PropUI.hint(e.message, 'blocking')}<div class="pr-actions"><button type="button" class="bh-btn" data-retry>Erneut laden</button><a class="bh-btn" href="/properties/ledger">Zu den Mieterkonten</a></div></div></div>`;
      host.querySelector('[data-retry]').addEventListener('click', () => show(host, at, app));
      return false;
    }
  }

  /** Opens, keeps or closes the dialog as the address says. */
  function sync(host, at, app) {
    const q = new URLSearchParams(location.search);
    const name = q.get('modal');
    const key = name ? `${at.number || ''}?${q}` : '';
    if (modal && modal.key === key) return;
    closeModal();
    if (!name || !data) return;
    const mine = { key };
    const done = () => { dirty = true; };
    const closed = () => {
      if (modal !== mine) return; // closed because the address moved on
      modal = null;
      if (history.state?.depth) history.back(); else app.go(under(at), true);
    };
    const onOpen = (dialog) => { if (!dialog.dataset.watched) { dialog.dataset.watched = '1'; dialog.addEventListener('close', closed); } };
    const context = { data, at, ref: q.get('ref'), done, onOpen };
    modal = mine;
    Promise.resolve().then(() => PropLedgerForms.open(name, context)).then((handle) => {
      if (!handle) { if (modal === mine) { modal = null; app.go(under(at), true); } return; }
      if (modal === mine) mine.close = handle.close; else handle.close();
    }).catch((e) => { if (modal === mine) { modal = null; app.go(under(at), true); } app.fail(e); });
    mine.close = () => {};
  }

  async function show(host, at, app) {
    const same = drawn === keyOf(at) && host.querySelector('.ld-page');
    const changed = dirty;
    if (!same || dirty) { if (!(await render(host, at, app))) return; }
    if (changed) app.changed(); // the counter of „Zuzuordnen“
    if (at.number && data) app.title(data.tenants.join(', ') || at.number);
    sync(host, at, app);
  }

  return { match, show, leave };
})();
