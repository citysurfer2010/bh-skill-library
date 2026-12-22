'use strict';
/**
 * Zahlungen (21.12.2026): invoices to pay. Lists Offen / Bezahlt / Nicht zahlen, upload of a PDF or photo (button or
 * drop), the detail opens in the side panel (fin-payment-detail.js) at /finance/payments/<id>.
 */
window.FinPayments = (() => {
  const { esc, euro, date, BASE } = Fin;
  const VIEWS = [['open', 'Offen'], ['paid', 'Bezahlt'], ['cancelled', 'Nicht zahlen']];
  const SOURCE = { upload: 'Hochgeladen', mail: 'E-Mail', drive: 'Drive-Ordner', manual: 'Von Hand', case: 'Vorgang' };
  let data = null; let host = null; let status = 'open';

  const hrefOf = (s) => `${BASE}/payments${s === 'open' ? '' : `/${s}`}`;
  const ICON = { open: 'euro', paid: 'check', cancelled: 'x' };
  const due = (p) => {
    if (!p.due_on) return '<span class="muted">–</span>';
    const late = p.status === 'open' && p.due_on < FinPaymentDetail.today();
    return `<span class="fin-num${late ? ' fin-pay-late' : ''}">${esc(date(p.due_on))}${late ? ' <span class="fin-tag fin-tag-danger">überfällig</span>' : ''}</span>`;
  };
  const columns = () => [
    { key: 'payee', label: 'Empfänger', html: (p) => `<strong>${esc(p.payee || 'Empfänger fehlt')}</strong>${p.uncertain.length ? ' <span class="fin-tag fin-tag-warn">prüfen</span>' : ''}` },
    { key: 'amount_cents', label: 'Betrag', align: 'right', html: (p) => (p.amount_cents ? `<span class="fin-num">${esc(euro(p.amount_cents))}</span>` : '<span class="muted">–</span>') },
    status === 'paid'
      ? { key: 'paid_on', label: 'Bezahlt am', sortValue: (p) => p.paid_on || '', html: (p) => (p.paid_on ? `<span class="fin-num">${esc(date(p.paid_on))}</span>${p.paid_from || p.paid_by === 'Kontoabgleich' ? `<div class="fin-hint fin-pay-src">${[p.paid_from ? `von ${esc(p.paid_from)}` : '', p.paid_by === 'Kontoabgleich' ? (p.paid_from ? 'erkannt' : 'aus dem Konto erkannt') : ''].filter(Boolean).join(' · ')}</div>` : ''}` : '–') }
      : { key: 'due_on', label: 'Fällig', sortValue: (p) => p.due_on || '9999', html: due },
    { key: 'reference', label: 'Verwendungszweck', html: (p) => esc(p.reference || p.invoice_no || '–') },
    { key: 'source', label: 'Quelle', html: (p) => `${esc(SOURCE[p.source] || p.source)}${p.source_title ? `<div class="fin-hint fin-pay-src">${esc(p.source_title)}</div>` : ''}` },
  ];

  /** One navigation: the sidebar, with the numbers once they are loaded (no second row of chips). */
  let kindItems = []; let last = null;
  /** view: open | paid | cancelled | kind-<code>. Invoice kinds (Krankenkasse …) follow with what is left to hand in. */
  function sidebar(view, counts = null) {
    last = [view, counts || last?.[1] || null];
    const c = last[1];
    ModuleSidebar.show({ title: 'Zahlungen', active: view.startsWith('kind-') ? view : `pay-${view}`, storageKey: 'finance-sidebar-collapsed',
      items: [...VIEWS.map(([k, l]) => ({ id: `pay-${k}`, label: l, href: hrefOf(k), icon: ICON[k], ...(c ? { count: c[k]?.n || 0 } : {}) })), ...kindItems] });
  }
  /** Loads the kinds once per page view of the module and redraws the sidebar with them. */
  async function loadKinds() {
    const list = await FinClaimBlock.kinds(true).catch(() => []);
    kindItems = list.map((k) => ({ id: `kind-${k.code}`, label: k.label, href: `${BASE}/payments/kind/${k.code}`, icon: 'page', count: k.todo }));
    if (last) sidebar(...last);
  }

  function draw() {
    const c = data.counts; const n = (s) => c[s]?.n || 0;
    sidebar(status, c);
    const sum = status === 'open' && c.open?.cents ? ` · zusammen ${euro(c.open.cents)}` : '';
    AppShell.listPage(host, {
      title: 'Zahlungen', sub: 'Rechnungen zum Bezahlen: mit dem QR-Code in der Banking-App zahlen; bezahlt wird im Konto erkannt oder von Hand markiert.',
      count: data.items.length, countLabel: `${data.items.length === 1 ? 'Rechnung' : 'Rechnungen'}${sum}`,
      list: `<div class="fin-pay-drop" data-pay-drop>${AppShell.list({ columns: columns(), rows: data.items, storageKey: 'finance-payments', className: 'fin-pay-list', rowHref: (p) => `${BASE}/payments/${p.id}`,
        empty: status === 'open' ? 'Keine offenen Rechnungen. Lade eine Rechnung hoch oder zieh sie hierher.' : 'Keine Einträge.' })}</div>`,
    });
    // Page buttons belong in the page header.
    host.querySelector('[data-page-actions]').insertAdjacentHTML('beforeend', '<button type="button" class="bh-btn bh-btn-primary" data-pay-upload>Rechnung hochladen</button><input type="file" data-pay-file accept="application/pdf,image/jpeg,image/png,image/webp" hidden>');
    const input = host.querySelector('[data-pay-file]');
    host.querySelector('[data-pay-upload]').addEventListener('click', () => input.click());
    input.addEventListener('change', () => { if (input.files[0]) upload(input.files[0]); input.value = ''; });
    const drop = host.querySelector('[data-pay-drop]');
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('is-over'); if (e.dataTransfer.files[0]) upload(e.dataTransfer.files[0]); });
  }

  async function upload(file) {
    if (file.size > 15 * 1024 * 1024) { Toast.error('Die Datei ist größer als 15 MB'); return; }
    const button = host.querySelector('[data-pay-upload]'); button.disabled = true; button.textContent = 'Wird gelesen …';
    try {
      const form = new FormData(); form.append('file', file, file.name);
      const out = await Fin.api('POST', '/payments/upload', form);
      Toast.success(out.duplicate ? 'Diese Rechnung gibt es schon' : 'Rechnung gelesen, bitte prüfen');
      history.pushState(null, '', `${BASE}/payments/${out.id}`);
      await render(host, 'open', out.id);
    } catch (e) { Toast.error(e.message); button.disabled = false; button.textContent = 'Rechnung hochladen'; }
  }

  async function reload() { data = await Fin.api('GET', `/payments?status=${status}`); draw(); }

  /** id: a payment to open in the panel (also one from another list). */
  async function render(target, view, id) {
    host = target; status = VIEWS.some(([k]) => k === view) ? view : 'open';
    let p = null;
    // A direct link to a paid or cancelled order shows its own list behind the panel.
    if (id) { try { p = await Fin.api('GET', `/payments/${id}`); status = p.status; } catch (e) { Toast.error(e.message); } }
    data = await Fin.api('GET', `/payments?status=${status}`);
    draw();
    return p ? detail(p) : undefined;
  }

  const go = (id) => { history.pushState(null, '', `${BASE}/payments/${id}`); return show(id); };
  const detail = (p) => FinPaymentDetail.open(p, { list: data.items, onChange: reload, onOpen: go, onClose: () => history.replaceState(null, '', hrefOf(status)) });

  async function show(id) {
    if (!id) { if (BHSideDrawer.isOpen()) BHSideDrawer.close({ silent: true }); return; }
    try { detail(await Fin.api('GET', `/payments/${id}`)); } catch (e) { Toast.error(e.message); }
  }

  const isOpen = (target) => !!data && target === host && host.querySelector('.fin-pay-list, .fin-pay-drop');
  /** The list on screen, for the sidebar while only the panel changes. */
  const current = () => status;
  return { render, show, isOpen, sidebar, loadKinds, current, VIEWS };
})();
