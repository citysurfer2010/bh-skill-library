'use strict';
/** Page "Fotos sortieren": views, month, selection, whole days, undo. Markup in topics-view.js. */
(async () => {
  const host = document.getElementById('page-host');
  const $ = (id) => document.getElementById(id);
  const stored = new URLSearchParams(location.search);
  let view = TopicsView.VIEWS.some(([k]) => k === stored.get('view')) ? stored.get('view') : 'work';
  let month = stored.get('month') || ''; let data = null; let status = null; let last = null; let anchor = null; let picker = null; let turn = 0; let busy = false;
  const selected = new Set();

  const paintBar = () => { const bar = $('tp-bar'); const html = TopicsView.bar(selected.size, last, view); bar.hidden = !html; bar.innerHTML = html; };
  function paintHead() {
    $('tp-progress').textContent = TopicsView.progress(status);
    $('tp-tabs').innerHTML = TopicsView.tabs(view, status && status.topics);
    const options = (data && data.months || []).map((m) => ({ value: m.month, label: `Monat: ${TopicsView.monthName(m.month)} (${TopicsView.num(m.count)})` }));
    $('tp-month').hidden = !options.length;
    if (!picker) picker = BHSelectCore.create($('tp-month'), { options, value: data && data.month, label: 'Monat', onChange: (v) => { month = v; load(); } });
    else picker.update({ options, value: data && data.month });
  }
  const total = () => data.months.find((m) => m.month === data.month)?.count || 0;
  /** Pictures that stay keep their image element, so a repaint loads nothing twice and the place stays. */
  function paintItems() {
    const images = new Map([...$('tp-list').querySelectorAll('.tp-tile')].map((t) => [t.dataset.id, t.querySelector('img')]));
    $('tp-list').innerHTML = TopicsView.days(data.items, view, selected, status)
      + (data.items.length < total() ? '<button type="button" class="bh-btn" data-more>Weitere laden</button>' : '');
    $('tp-list').querySelectorAll('.tp-tile').forEach((t) => { const img = images.get(t.dataset.id); if (img) t.querySelector('img').replaceWith(img); });
    $('tp-list').removeAttribute('aria-busy');
  }

  /** While a change runs nothing can be clicked a second time. */
  function lock(on) {
    busy = on;
    for (const id of ['tp-bar', 'tp-list']) {
      if (on) $(id).setAttribute('aria-busy', 'true'); else $(id).removeAttribute('aria-busy');
      $(id).querySelectorAll('button').forEach((b) => { b.disabled = on; });
    }
  }
  async function locked(fn) {
    if (busy) return;
    lock(true);
    try { await fn(); } catch (e) { Toast.error(e.message); } finally { lock(false); }
  }
  /** After a change: the same month with as many pages as were loaded, and the new numbers. */
  async function refresh() {
    const mine = ++turn; const size = data.pageSize;
    month = data.month || '';
    const pages = Array.from({ length: Math.max(1, Math.ceil(data.items.length / size)) }, (_, i) => fetchJson(query(i * size)));
    const [lists, numbers] = await Promise.all([Promise.all(pages), fetchJson('/api/topics/status')]);
    if (mine !== turn) return;
    data = { ...lists[0], items: lists.flatMap((l) => l.items) }; status = numbers;
    selected.clear(); anchor = null; paintHead(); paintItems(); paintBar(); lock(true);
  }

  const query = (offset) => `/api/topics?view=${view}${month ? `&month=${month}` : ''}&offset=${offset}`;
  /** Loads view and numbers; an older answer never overwrites a newer choice. */
  async function load() {
    const mine = ++turn;
    history.replaceState(null, '', `${location.pathname}?view=${view}${month ? `&month=${month}` : ''}`);
    selected.clear(); anchor = null; paintBar(); $('tp-list').setAttribute('aria-busy', 'true');
    try {
      const [list, numbers] = await Promise.all([fetchJson(query(0)), fetchJson('/api/topics/status')]);
      if (mine !== turn) return;
      data = list; status = numbers; paintHead(); paintItems();
    } catch (e) {
      if (mine !== turn) return;
      $('tp-list').removeAttribute('aria-busy');
      $('tp-list').innerHTML = `<div class="empty">${AppShell.esc(e.message)}<br><button type="button" class="bh-btn mt-12" data-retry>Erneut laden</button></div>`;
    }
  }
  async function fetchJson(url) {
    const res = await fetch(APP_BASE + url, { credentials: 'same-origin' });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body) throw new Error((body && body.error) || 'Die Bilder sind gerade nicht erreichbar.');
    return body;
  }

  const choose = (topic, args) => locked(async () => {
    const done = await BeamerApi.send('/topics/set', { topic, ...args });
    if (done.changed) last = { ...done, topic };
    await refresh();
  });

  function toggle(tile, range) {
    const tiles = [...host.querySelectorAll('.tp-tile')];
    const at = tiles.indexOf(tile); const on = !selected.has(tile.dataset.id);
    const from = range && anchor !== null ? Math.min(anchor, at) : at; const to = range && anchor !== null ? Math.max(anchor, at) : at;
    for (const t of tiles.slice(from, to + 1)) { if (on) selected.add(t.dataset.id); else selected.delete(t.dataset.id); t.setAttribute('aria-pressed', String(on)); }
    anchor = at; last = null; paintBar();
  }

  function select(tiles) {
    for (const t of tiles) { selected.add(t.dataset.id); t.setAttribute('aria-pressed', 'true'); }
    last = null; paintBar();
  }

  host.addEventListener('click', async (e) => {
    const hit = e.target.closest('button');
    if (!hit) return;
    const d = hit.dataset;
    if (d.id) toggle(hit, e.shiftKey);
    else if (d.view) { view = d.view; month = ''; last = null; load(); }
    else if (d.day) choose(d.topic, { day: d.day, view });
    else if (d.choose) choose(d.choose, { ids: [...selected] });
    else if ('all' in d) select([...host.querySelectorAll('.tp-tile')]);
    else if ('look' in d) { const [id] = selected; TopicsView.look(id, host.querySelector(`.tp-tile[data-id="${id}"]`).getAttribute('aria-label')); }
    else if ('clear' in d) { selected.clear(); host.querySelectorAll('.tp-tile').forEach((t) => t.setAttribute('aria-pressed', 'false')); paintBar(); }
    else if ('retry' in d) load();
    else if ('undo' in d) locked(async () => { await BeamerApi.send('/topics/undo', { undo: last.undo }); last = null; await refresh(); last = { undone: true }; paintBar(); });
    else if ('more' in d) locked(async () => { const next = await fetchJson(query(data.items.length)); data.items = data.items.concat(next.items); paintItems(); });
  });

  Navbar.render('home', null);
  AppShell.crumbs([['Beamer', '/beamer/'], ['Fotos sortieren']]);
  AppShell.loading(host, 'Fotos sortieren', 'cards');
  try { Navbar.render('home', await BeamerApi.me()); } catch (e) { Toast.error(e.message); }
  AppShell.render(host, `<header class="app-topbar"><div><h1>Fotos sortieren</h1><div class="sub">Berufliche Bilder und Dokumente bleiben aus Filmen und Bilderschauen heraus, auch aus den Monatsalben vom Handy.</div></div><div class="app-topbar-actions" data-page-actions></div></header>
    <div class="tp-filters"><div class="tp-tabs" id="tp-tabs" role="tablist" aria-label="Ansicht">${TopicsView.tabs(view)}</div><div id="tp-month" hidden></div></div>
    <p class="tp-progress" id="tp-progress" role="status"></p>
    <div id="tp-list" aria-busy="true">${AppShell.skeleton('cards')}</div>
    <div class="tp-bar" id="tp-bar" role="region" aria-label="Auswahl" hidden></div>`);
  load();
})();
