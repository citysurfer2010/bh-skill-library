'use strict';
/**
 * Module Verträge (21.12.2026): running contracts with partner (contacts app), contribution per month and the bookings that
 * belong to them. /finance/contracts?view=active|ending|ended|all · /finance/contracts/V000001 opens the contract.
 */
window.FinContracts = (() => {
  const { esc, euro, date, BASE } = Fin;
  const VIEWS = [['active', 'Aktiv', 'check'], ['ending', 'Kündbar in 90 Tagen', 'clock'], ['ended', 'Gekündigt / beendet', 'x'], ['all', 'Alle', 'list'], ['suggestions', 'Vorschläge', 'spark']];
  let host = null; let data = null; let view = 'active'; let sugCount = null;
  const soon = () => new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10);
  const href = (v = view, n = null) => `${BASE}/contracts${n ? `/${n}` : ''}${v === 'active' ? '' : `?view=${v}`}`;

  function sidebar() {
    ModuleSidebar.show({ title: 'Verträge', active: `ct-${view}`, storageKey: 'finance-sidebar-collapsed',
      items: VIEWS.map(([k, l, icon]) => ({ id: `ct-${k}`, label: l, href: href(k), icon, ...(k === 'suggestions' ? (sugCount == null ? {} : { count: sugCount }) : data ? { count: data.counts[k] } : {}) })) });
  }
  const missing = (c) => [!c.end_on && 'Laufzeit', !c.notice && 'Kündigungsfrist'].filter(Boolean);
  const columns = () => [
    { key: 'title', label: 'Vertrag', html: (c) => `<strong>${esc(c.title)}</strong>${c.status !== 'active' ? ` <span class="fin-ct-badge">${esc(c.status_label)}</span>` : ''}<div class="fin-hint fin-pay-src">${esc([c.number, c.contract_no].filter(Boolean).join(' · '))}</div>${c.status === 'active' && missing(c).length ? `<div class="fin-hint fin-pay-src fin-ct-missing">fehlt: ${esc(missing(c).join(', '))}</div>` : ''}`
      + `<div class="fin-hint fin-pay-src fin-ct-phone">${esc([c.partner_name, c.cancel_by ? `kündigen bis ${date(c.cancel_by)}` : ''].filter(Boolean).join(' · '))}</div>` },
    { key: 'partner_name', label: 'Partner', html: (c) => esc(c.partner_name || '–') },
    { key: 'kind', label: 'Art', html: (c) => esc(c.kind_label), sortValue: (c) => c.kind_label },
    { key: 'amount_cents', label: 'Beitrag', align: 'right', html: (c) => (c.amount_cents != null ? `<span class="fin-num">${esc(euro(c.amount_cents))}</span><div class="fin-hint fin-pay-src">${esc(c.interval_label)}</div>` : '–') },
    { key: 'monthly_cents', label: 'Im Monat', align: 'right', html: (c) => (c.monthly_cents ? `<span class="fin-num">${esc(euro(c.monthly_cents))}</span>` : '–') },
    { key: 'cancel_by', label: 'Kündigen bis', html: (c) => (c.cancel_by ? `<span class="${c.status === 'active' && c.cancel_by <= soon() ? 'fin-ct-soon' : ''}">${esc(date(c.cancel_by))}</span>` : '–') },
    { key: 'tx_count', label: 'Buchungen', align: 'right', html: (c) => esc(c.tx_count) },
  ];

  function newContract() {
    BHModal.open({ title: 'Neuer Vertrag', submitLabel: 'Anlegen',
      body: '<label class="bh-label" for="nc-title">Bezeichnung</label><input id="nc-title" class="bh-input" required autocomplete="off" placeholder="z. B. Hausratversicherung">',
      onSubmit: async (root) => { const c = await Fin.api('POST', '/contracts', { title: root.querySelector('#nc-title').value }); Toast.success(`${c.number} angelegt`); await reload(); go(c.number); } });
  }

  function draw() {
    sidebar();
    AppShell.listPage(host, { title: 'Verträge', sub: `Laufende Verträge mit Vertragspartner und den Buchungen dazu. Aktiv zusammen ${euro(data.monthly_cents)} im Monat.`,
      count: data.items.length, countLabel: data.items.length === 1 ? 'Vertrag' : 'Verträge',
      toolbarLeft: AppShell.chips(VIEWS.map(([k, l]) => [k, l, k === 'suggestions' ? sugCount : data.counts[k]]), view, (v) => href(v)),
      list: AppShell.list({ columns: columns(), rows: data.items, storageKey: 'finance-contracts', className: 'fin-ct-list', rowHref: (c) => href(view, c.number),
        empty: view === 'active' ? 'Noch keine Verträge. „Neuer Vertrag“ legt einen an.' : 'Keine Verträge.' }) });
    AppShell.actions('<button type="button" class="bh-btn bh-btn-primary" data-new-contract>Neuer Vertrag</button>');
    document.querySelector('[data-new-contract]')?.addEventListener('click', newContract);
  }

  async function reload() { data = await Fin.api('GET', `/contracts?view=${view}`); draw(); }
  const countSuggestions = () => Fin.api('GET', '/contracts/suggestions').then((r) => { sugCount = r.items.length; sidebar(); }).catch(() => {});
  async function render(target, v, number) {
    host = target; view = VIEWS.some(([k]) => k === v) ? v : 'active';
    if (view === 'suggestions') { data = null; sidebar(); return FinContractSuggestions.render(host, { views: VIEWS, onCount: (n) => { sugCount = n; sidebar(); } }); }
    await reload(); countSuggestions(); return show(number);
  }
  const go = (n) => { history.pushState(null, '', href(view, n)); return show(n); };

  async function show(number) {
    if (!number) { if (BHSideDrawer.isOpen()) BHSideDrawer.close({ silent: true }); return; }
    try {
      const c = await Fin.api('GET', `/contracts/${number}`); const list = data.items; const i = list.findIndex((x) => x.number === c.number);
      const o = { title: esc(c.title), body: FinContractForm.html(c, data), storageKey: 'finance-contract', position: i >= 0 ? `${i + 1} von ${list.length}` : '',
        prev: i > 0 ? () => go(list[i - 1].number) : null, next: i >= 0 && i < list.length - 1 ? () => go(list[i + 1].number) : null,
        onClose: () => history.replaceState(null, '', href()) };
      if (BHSideDrawer.isOpen()) BHSideDrawer.update(o); else BHSideDrawer.open(o);
      await FinContractForm.bind(document.querySelector('.bh-sd-panel'), c, data, async (next) => { await reload(); show(next.number); });
    } catch (e) { Toast.error(e.message); }
  }
  const isOpen = (target, v) => view !== 'suggestions' && !!data && target === host && v === view && !!host.querySelector('.fin-ct-list');

  return { render, show, isOpen };
})();
