'use strict';
/** The filters of all three views; they live in the address, so a view can be shared and survives a reload. */
window.CaseFilters = (() => {
  const KEYS = ['q', 'type', 'unit', 'who', 'due', 'top', 'phase'];
  const read = () => Object.fromEntries([...new URLSearchParams(location.search)].filter(([k]) => KEYS.includes(k)));
  const write = (f) => {
    const q = new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString();
    history.replaceState(null, '', location.pathname + (q ? `?${q}` : ''));
  };

  function mount(host, { meta, view, onChange }) {
    const f = read();
    const any = (label, options) => [{ value: '', label }, ...options];
    const selects = [
      ['type', 'Art', any('Alle Arten', meta.types.map((t) => ({ value: t.key, label: t.label })))],
      ['unit', 'Wohnung', any('Alle Wohnungen', meta.units.map((u) => ({ value: u.ref, label: u.label })))],
      ...(view === 'mine' ? [] : [['who', 'Wer ist dran', any('Alle Personen', [{ value: 'me', label: 'Ich' }, { value: 'zottel', label: 'Zottel' }, { value: 'agent', label: 'Entwicklungs-Agent' }, { value: 'person', label: 'Personen' }, { value: 'external', label: 'Extern' }])]]),
      ['due', 'Frist', any('Alle Fristen', [{ value: 'overdue', label: 'Überfällig' }, { value: 'week', label: 'In 7 Tagen' }])],
      ...(view === 'list' ? [['phase', 'Phase', any('Alle ohne Abgebrochene', Object.entries(meta.phases).map(([value, label]) => ({ value, label })))]] : []),
    ];
    host.innerHTML = `<button type="button" class="bh-btn bh-btn-sm cs-filter-toggle" aria-expanded="false">Filter</button>
      <div class="cs-filters">${selects.map(([k]) => `<div data-filter="${k}"></div>`).join('')}
      <button type="button" class="bh-btn bh-btn-sm" data-top aria-pressed="${f.top === '1'}">Nur Hauptvorgänge</button></div>`;
    const toggle = host.querySelector('.cs-filter-toggle');
    const count = () => { const used = Object.keys(read()).filter((k) => k !== 'q').length; toggle.textContent = used ? `Filter (${used})` : 'Filter'; };
    const set = (k, v) => { write({ ...read(), [k]: v }); count(); onChange(); };
    for (const [k, label, options] of selects) {
      const select = BHSelectCore.create(host.querySelector(`[data-filter="${k}"]`), { value: f[k] || '', label, size: 'sm', options, onChange: (v) => { select.update({ value: v }); set(k, v); } });
    }
    count();
    toggle.addEventListener('click', () => toggle.setAttribute('aria-expanded', String(host.classList.toggle('is-open'))));
    const top = host.querySelector('[data-top]');
    top.addEventListener('click', () => { const on = top.getAttribute('aria-pressed') !== 'true'; top.setAttribute('aria-pressed', String(on)); set('top', on ? '1' : ''); });
  }

  return { read, write, mount };
})();
