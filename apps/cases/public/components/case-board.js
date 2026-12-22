'use strict';
/** Board: one column per phase (drag on the desktop), on the phone the phases are tabs. "Erledigt" shows the last 30 days. */
window.CaseBoard = (() => {
  const esc = (s) => CaseUI.esc(s);
  const PHASES = ['open', 'in_progress', 'waiting', 'done'];
  let active = 'open';

  function render(el, items, meta, { onMove, groupBy }) {
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const by = Object.fromEntries(PHASES.map((p) => [p, items.filter((c) => c.phase === p && (p !== 'done' || (c.closed_at || '') >= since))]));
    const cards = (list) => {
      if (!groupBy) return list.map((c) => CaseCard.html(c, { from: 'board' })).join('');
      const groups = [...new Set(list.map(groupBy))].sort((a, b) => a.localeCompare(b, 'de'));
      return groups.map((g) => `<h3 class="cs-group">${esc(g)}</h3>${list.filter((c) => groupBy(c) === g).map((c) => CaseCard.html(c, { from: 'board' })).join('')}`).join('');
    };
    el.innerHTML = `<div class="cs-tabs" role="tablist" aria-label="Phase">${PHASES.map((p) => `<button type="button" role="tab" data-tab="${p}" aria-selected="${p === active}">${esc(meta.phases[p])} <span>${by[p].length}</span></button>`).join('')}</div>
      <div class="cs-board">${PHASES.map((p) => `<section class="cs-col${p === active ? ' is-active' : ''}" data-phase="${p}" aria-label="${esc(meta.phases[p])}">
        <h2>${esc(meta.phases[p])} <span>${by[p].length}</span></h2>${p === 'done' ? '<p class="cs-muted">Erledigt in den letzten 30 Tagen</p>' : ''}
        ${cards(by[p]) || '<p class="cs-empty">Nichts hier.</p>'}</section>`).join('')}</div>`;
    CaseCard.mountStatus(el, items, meta, onMove);

    el.onclick = (e) => {
      const tab = e.target.closest('[data-tab]'); if (!tab) return;
      active = tab.dataset.tab;
      el.querySelectorAll('[data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b === tab)));
      el.querySelectorAll('.cs-col').forEach((c) => c.classList.toggle('is-active', c.dataset.phase === active));
    };
    el.ondragstart = (e) => { const card = e.target.closest('.cs-card'); if (card) e.dataTransfer.setData('text/case', card.dataset.number); };
    el.ondragover = (e) => { const col = e.target.closest('.cs-col'); if (col && e.dataTransfer.types.includes('text/case')) { e.preventDefault(); col.classList.add('is-over'); } };
    el.ondragleave = (e) => { const col = e.target.closest('.cs-col'); if (col && !col.contains(e.relatedTarget)) col.classList.remove('is-over'); };
    el.ondrop = (e) => {
      const col = e.target.closest('.cs-col'); const c = items.find((x) => x.number === e.dataTransfer.getData('text/case'));
      if (!col || !c) return;
      e.preventDefault(); col.classList.remove('is-over');
      if (c.phase !== col.dataset.phase) onMove(c, { phase: col.dataset.phase });
    };
  }

  return { render };
})();
