'use strict';
/** Switch between board and table, and the filters of all views; they live in the address, so a view can be shared and survives a reload. */
window.CaseFilters = (() => {
  const KEYS = ['q', 'type', 'subtype', 'unit', 'who', 'due', 'top', 'phase', 'group'];
  const VIEW_KEY = 'cases-view';
  const SWITCH = [['board', 'Board', '<path d="M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z"/>'], ['list', 'Tabelle', '<path d="M3 5h18v14H3zM3 10h18M3 15h18M9 10v9"/>']];
  let switched = false; // the switch was used: it keeps the focus in the new view
  const read = () => Object.fromEntries([...new URLSearchParams(location.search)].filter(([k]) => KEYS.includes(k)));
  const write = (f) => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    history.replaceState(null, '', location.pathname + (q ? `?${q}` : '')); CaseModal.at();
  };
  /** Board or table: whichever was used last. */
  const remember = (view) => { if (SWITCH.some(([v]) => v === view)) localStorage.setItem(VIEW_KEY, view); };
  const lastView = () => (localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'board');

  /** [key, name, options]; the subtype only makes sense within a type. */
  function choices(meta, view, f) {
    const own = view === 'mine' || view === 'actions'; const type = meta.types.find((t) => t.key === (f.type || f.subtype?.split(':')[0]));
    return [
      ['unit', 'Wohnung', 'Alle Wohnungen', meta.units.map((u) => ({ value: u.ref, label: u.label }))],
      ['type', 'Art', 'Alle Arten', CaseUI.typeOptions(meta, meta.types)],
      type?.subtypes.length && ['subtype', 'Unterart', 'Alle Unterarten', type.subtypes.map((s) => ({ value: `${type.key}:${s.key}`, label: s.label }))],
      ['due', 'Frist', 'Alle Fristen', [{ value: 'overdue', label: 'Überfällig' }, { value: 'week', label: 'In 7 Tagen' }]],
      !own && ['who', 'Wer ist dran', 'Alle Personen', [{ value: 'me', label: 'Ich' }, { value: 'zottel', label: 'Zottel' }, { value: 'agent', label: 'Entwicklungs-Agent' }, { value: 'person', label: 'Personen' }, { value: 'external', label: 'Extern' }]],
      view === 'list' && ['phase', 'Phase', 'Alle ohne Abgebrochene', Object.entries(meta.phases).map(([value, label]) => ({ value, label }))],
      !own && ['group', 'Gruppieren', 'Nicht gruppiert', [{ value: 'type', label: 'Nach Art' }, { value: 'subtype', label: 'Nach Unterart' }]],
    ].filter(Boolean);
  }

  function mount(host, { meta, view, onChange, onView }) {
    const both = SWITCH.some(([v]) => v === view);
    host.innerHTML = `${both ? `<div class="cs-switch" role="group" aria-label="Ansicht">${SWITCH.map(([v, label, d]) => `<button type="button" data-view-to="${v}" aria-pressed="${v === view}"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true">${d}</svg>${label}</button>`).join('')}</div>` : ''}
      <button type="button" class="bh-btn bh-btn-sm cs-filter-toggle" aria-expanded="false">Filter</button><div class="cs-filters"></div>`;
    const toggle = host.querySelector('.cs-filter-toggle'); const bar = host.querySelector('.cs-filters');

    function draw(focus) {
      const f = read(); const list = choices(meta, view, f);
      const used = [...list.map(([k]) => k), 'top'].filter((k) => k !== 'group' && f[k]).length;
      toggle.textContent = used ? `Filter (${used})` : 'Filter';
      bar.innerHTML = `${list.map(([k]) => `<div data-filter="${k}" class="${f[k] ? 'is-set' : ''}"></div>`).join('')}<button type="button" class="cs-pill" data-top aria-pressed="${f.top === '1'}" title="Nur Hauptvorgänge, ohne Untervorgänge">Hauptvorgänge</button>${used ? '<button type="button" class="cs-linkbtn" data-reset>Zurücksetzen</button>' : ''}`;
      for (const [k, name, all, options] of list) {
        const chosen = options.find((o) => o.value === f[k])?.label;
        BHSelectCore.create(bar.querySelector(`[data-filter="${k}"]`), { value: f[k] || '', label: `${name}: ${chosen || all}`, triggerText: chosen ? `${name}: ${chosen}` : name, options: [{ value: '', label: all }, ...options],
          onChange: (v) => set({ [k]: v, ...(k === 'type' ? { subtype: '' } : {}) }, `[data-filter="${k}"] button`) });
      }
      if (focus) bar.querySelector(focus)?.focus();
    }
    function set(patch, focus) { write({ ...read(), ...patch }); draw(focus); onChange(); }

    draw();
    bar.addEventListener('click', (e) => {
      if (e.target.closest('[data-top]')) set({ top: read().top === '1' ? '' : '1' }, '[data-top]');
      if (e.target.closest('[data-reset]')) { const { q, group } = read(); write({ q, group }); draw('button'); onChange(); }
    });
    host.querySelectorAll('[data-view-to]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.viewTo !== view) { switched = true; onView(b.dataset.viewTo); } }));
    if (switched) { switched = false; host.querySelector('[data-view-to][aria-pressed="true"]')?.focus(); }
    toggle.addEventListener('click', () => toggle.setAttribute('aria-expanded', String(host.classList.toggle('is-open'))));
  }

  /** The address of a case, or back of its list, with the view and the filters that are set: nothing is lost by looking at a case or by a reload. */
  function carry(href) {
    const to = new URL(href, location.origin);
    const from = new URLSearchParams(location.search).get('from') || /^\/cases\/(actions|mine|board|list)\/?$/.exec(location.pathname)?.[1];
    if (from && to.pathname.startsWith('/cases/c/') && !to.searchParams.has('from')) to.searchParams.set('from', from);
    for (const [k, v] of Object.entries(read())) if (!to.searchParams.has(k)) to.searchParams.set(k, v);
    return to.pathname + to.search;
  }

  /** The heading of a case under "Gruppieren", or null. */
  function groupName(group) {
    if (group === 'type') return (c) => c.type_label;
    return group === 'subtype' ? (c) => c.subtype_label || 'Ohne Unterart' : null;
  }

  return { read, write, mount, groupName, lastView, remember, carry };
})();
