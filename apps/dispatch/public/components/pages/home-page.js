'use strict';
/**
 * BH Versand
 *   /            Zu prüfen · /sent Versendet · /open Offen/Fehler · /all Alle
 *   /new         write a letter (?contact=C000001) · /s/<VS-0001>/letter change it
 *   /s/<VS-0001> one shipment (?from=due|sent|open|all) · /settings
 * Loading standard: frame at once, placeholders only when the data takes longer than 100 ms.
 */
(async () => {
  const BASE = '/dispatch';
  const strip = document.createElement('div'); strip.className = 'vs-credit';
  const host = document.createElement('div'); host.className = 'vs-root'; document.getElementById('page-host').append(strip, host);
  const credit = DispatchCredit.mount(strip);
  const slow = async (show, promise) => { const t = setTimeout(show, 100); try { return await promise; } finally { clearTimeout(t); } };
  let me = null; let list = null; let shown = ''; let q = ''; let ticket = 0; let record = null; let order = []; let timer = null; let counts = {};

  const path = () => location.pathname.slice(BASE.length).replace(/\/$/, '') || '/';
  const number = () => /^\/s\/(VS-\d{4,})$/i.exec(path())?.[1]?.toUpperCase() || null;
  const letterOf = () => (path() === '/new' ? 'new' : /^\/s\/(VS-\d{4,})\/letter$/i.exec(path())?.[1]?.toUpperCase() || null);
  const from = () => { const f = new URLSearchParams(location.search).get('from'); return DispatchList.TITLES[f] ? f : 'due'; };
  const hrefOf = (view) => `${BASE}/${view === 'due' ? '' : view}`;

  function sidebar(active) {
    const item = (id, label, icon, count) => ({ id, label, href: ['settings', 'credit', 'new'].includes(id) ? `${BASE}/${id}` : hrefOf(id), icon, ...(count ? { count } : {}) });
    ModuleSidebar.show({ title: 'Versand', active, storageKey: 'dispatch-sidebar-collapsed', items: [
      item('new', 'Brief schreiben', 'plus', 0), item('due', 'Zu prüfen', 'inbox', counts.due), item('sent', 'Versendet', 'send', 0), item('open', 'Offen/Fehler', 'clock', counts.open), item('all', 'Alle', 'list', 0), item('credit', 'Guthaben aufladen', 'euro', 0), item('settings', 'Einstellungen', 'settings', 0)] });
  }

  /** While something is being sent the view reloads itself. */
  let wasRunning = false;
  const poll = (running) => {
    clearTimeout(timer);
    if (wasRunning && !running) credit.refresh();
    wasRunning = running;
    if (running) timer = setTimeout(() => route().catch(fail), 1500);
  };
  const afterSend = () => { wasRunning = true; setTimeout(() => route().catch(fail), 300); };
  const send = (numbers) => DispatchSend.open(numbers, afterSend).catch(fail);

  async function showList(view) {
    const mine = ++ticket;
    if (shown !== view || !list || !host.contains(list.page.root)) {
      shown = view; record = null;
      list = DispatchList.mount(host, { view, q, onSend: send, reload: () => { credit.refresh(); return showList(view).catch(fail); }, onSearch: (v) => { q = v; showList(view).catch(fail); } });
    }
    const data = await slow(() => list.loading(), DispatchApi.list(view, q));
    if (mine !== ticket) return;
    counts = data.counts; sidebar(view); order = data.items.map((s) => s.number);
    list.set(data.items, list.quote || null);
    const running = data.items.some((s) => s.running);
    if (running && list.quote) { poll(true); return; } // while sending: no balance query every 1,5 seconds
    if (data.items.length) {
      const quote = await DispatchApi.preview(order);
      if (mine !== ticket) return;
      list.quote = { balance: quote.balance_cents, items: new Map(quote.items.map((x) => [x.number, x])) };
    } else list.quote = { balance: null, items: new Map() };
    list.set(data.items, list.quote);
    poll(running);
  }

  const context = () => ({
    s: record.s, send,
    open: (options) => BHModal.open(options),
    // saved() and notSaved() run before the record is drawn again
    save: (patch, saved, notSaved) => act(null, () => DispatchApi.update(record.s.number, { version: record.s.version, ...patch }).then(saved, (e) => { notSaved?.(e); throw e; })),
    run: (button, fn) => act(button, fn),
  });
  async function act(button, fn) {
    if (button) button.disabled = true;
    try { await fn(); } catch (e) { Toast.show(e.message, 'error'); }
    credit.refresh();
    await route().catch(fail);
  }

  async function showRecord(n) {
    const mine = ++ticket; const view = from();
    if (shown !== 'record') { shown = 'record'; list = null; await slow(() => { host.innerHTML = AppShell.skeleton('form'); }, Promise.resolve()); }
    // no skeleton over the record that is already there: it would wipe what is being typed
    const there = () => host.querySelector('.vs-rec')?.dataset.number === n;
    const [s, data] = await slow(() => { if (!there()) host.innerHTML = AppShell.skeleton('form'); }, Promise.all([DispatchApi.get(n), DispatchApi.list(view, '')]));
    if (mine !== ticket) return;
    counts = data.counts; sidebar(view);
    // the order of the list one came from; a shipment that just left it keeps its neighbours
    if (!order.includes(n)) order = data.items.map((x) => x.number);
    const i = order.indexOf(n); const link = (x) => (x ? `${BASE}/s/${x}?from=${view}` : null);
    const same = record?.s.number === n;
    record = { s, quote: same ? record.quote : null };
    const ctx = { back: hrefOf(view), position: i >= 0 ? `${i + 1} von ${order.length}` : '', prev: i > 0 ? link(order[i - 1]) : null, next: i >= 0 ? link(order[i + 1]) : null, save: (p) => context().save(p) };
    AppShell.crumbs([['BH Versand', `${BASE}/`], [DispatchList.TITLES[view], hrefOf(view)], [s.number]]);
    DispatchRecord.render(host, s, { ...ctx, quote: record.quote });
    poll(s.running);
    const [quote, linked] = await Promise.all([s.running ? record.quote : DispatchApi.preview([n]).catch(() => null), s.case_ref ? DispatchApi.caseState(n).catch(() => null) : null]);
    if (mine !== ticket) return;
    record.quote = quote;
    if (quote && !DispatchRecord.dirty(host) && !host.querySelector('.vs-rec-side :focus')) DispatchRecord.render(host, s, { ...ctx, quote });
    const slot = host.querySelector('[data-case]');
    if (slot && linked) slot.innerHTML = `<span class="vs-muted">${DispatchUI.esc(linked.status_label)}</span>${linked.can_mark ? ' <button type="button" class="bh-btn bh-btn-sm" data-case-sent>Vorgang auf „Versendet“ setzen</button>' : ''}`;
  }

  async function showLetter(which) {
    const mine = ++ticket; shown = 'letter'; list = null; record = null; poll(false); sidebar(which === 'new' ? 'new' : 'due');
    AppShell.crumbs([['BH Versand', `${BASE}/`], ...(which === 'new' ? [['Brief schreiben']] : [[which, `${BASE}/s/${which}`], ['Brief ändern']])]);
    host.innerHTML = AppShell.skeleton('form');
    const s = which === 'new' ? null : await DispatchApi.get(which);
    if (mine !== ticket) return;
    if (s && (!s.letter?.text || s.locked)) { move(`${BASE}/s/${which}`); return; }
    await DispatchLetter.mount(host, { s, contact: new URLSearchParams(location.search).get('contact') || '', done: (n) => { credit.refresh(); move(`${BASE}/s/${n}`); } });
  }

  async function route() {
    const n = number();
    const view = n ? from() : path() === '/' ? 'due' : path().slice(1);
    Navbar.render('home', me);
    if (view === 'credit') {
      ticket += 1; shown = 'credit'; list = null; record = null; poll(false); sidebar('credit');
      AppShell.crumbs([['BH Versand', `${BASE}/`], ['Guthaben aufladen']]);
      credit.page(host);
      return;
    }
    if (view === 'settings') {
      ticket += 1; shown = 'settings'; list = null; record = null; poll(false); sidebar('settings');
      AppShell.crumbs([['BH Versand', `${BASE}/`], ['Einstellungen']]);
      await DispatchSettings.render(host);
      return;
    }
    if (letterOf()) { await showLetter(letterOf()); return; }
    if (n) { await showRecord(n); return; }
    sidebar(view);
    AppShell.crumbs([['BH Versand', `${BASE}/`], [DispatchList.TITLES[view]]]);
    await showList(view);
  }

  const fail = (e) => Toast.show(e.message || 'Fehler beim Laden', 'error');
  const unsaved = () => (!!record && DispatchRecord.dirty(host)) || DispatchLetter.dirty(host);
  let here = location.href;
  const move = (href) => { document.querySelector('dialog.bh-modal')?.close(); host.querySelector('.vs-rec')?.removeAttribute('data-number'); history.pushState(null, '', href); here = location.href; route().catch(fail); };
  const go = (href) => {
    if (!unsaved()) { move(href); return; }
    BHModal.open({ title: 'Änderungen verwerfen?', body: '<p>Die Eingaben sind noch nicht gespeichert.</p>', submitLabel: 'Verwerfen', danger: true, onSubmit: async () => { record = null; host.innerHTML = ''; setTimeout(() => move(href), 0); return null; } });
  };
  AppShell.links(`${BASE}/`, go);
  window.addEventListener('popstate', () => {
    if (unsaved()) { const to = location.href; history.pushState(null, '', here); go(to); return; }
    here = location.href; route().catch(fail);
  });
  window.addEventListener('beforeunload', (e) => { if (unsaved()) e.preventDefault(); });
  window.matchMedia('(max-width: 900px), (max-height: 500px)').addEventListener('change', () => list?.redraw());
  DispatchRecord.bind(host, context);
  // the remaining minutes on "Stornieren"
  setInterval(() => host.querySelectorAll('[data-until]').forEach((b) => {
    const left = Math.max(0, Math.round((Date.parse(b.dataset.until) - Date.now()) / 1000));
    if (!left) { b.remove(); return; }
    b.textContent = `Stornieren (noch ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')})`;
  }), 1000);
  Navbar.render('home', null);
  AppShell.loading(host, 'Zu prüfen', 'table');
  try { me = await DispatchApi.me(); } catch (e) { fail(e); return; }
  shown = ''; route().catch(fail);
  credit.refresh(); // the page does not wait for it
  // letters under way: ask once when the page is opened
  DispatchApi.tracking().catch(() => {});
})();
