'use strict';
/** The page "Aktionen": when on the left, what and how in the middle, the button on the right. The same task for several cases is one block. */
window.CaseActionsPage = (() => {
  const esc = (s) => CaseUI.esc(s);
  const BUNDLE_FROM = 3;
  const GROUPS = [['Überfällig', (n) => n < 0], ['Heute', (n) => n === 0], ['In den nächsten 7 Tagen', (n) => n <= 7], ['Später', (n) => n < Infinity], ['Ohne Frist', () => true]];
  /** What the person does alone, outside of the app; the button only ticks it off. */
  const ALONE = ['todo', 'next'];
  const opened = new Set(); // blocks stay open when the list is drawn again

  const daysTo = (day) => (day ? Math.round((Date.parse(day) - Date.parse(CaseUI.today())) / 86_400_000) : Infinity);
  const away = (n) => (n < 0 ? `Seit ${-n} ${n === -1 ? 'Tag' : 'Tagen'}` : n === 0 ? 'Heute' : n === 1 ? 'Morgen' : `In ${n} Tagen`);

  function when(t) {
    const n = daysTo(t.due_on);
    return `<div class="cs-when${n < 0 ? ' is-overdue' : n <= 7 ? ' is-soon' : ''}">${t.due_on ? `<strong>${esc(CaseUI.date(t.due_on))}</strong><span>${away(n)}</span>` : ''}</div>`;
  }

  const caseLink = (t) => `<a href="/cases/c/${esc(t.case.number)}?from=actions" title="${esc(t.case.number)} öffnen">${esc(t.case.title)}</a>`;
  const how = (t) => (t.kind === 'assign' ? `Gehört ${t.proposal ? 'es' : 'sie'} zum Vorgang unten? ${t.detail}` : t.detail) || (ALONE.includes(t.kind) ? 'Machst du selbst. Danach hier abhaken.' : '');

  const single = ({ t, i }) => (t.kind === 'proposal' ? CaseProposals.row(t, i, t.suggestion.due_on ? when(t.suggestion) : '<div class="cs-when"><span>Ohne Frist</span></div>') : `<li class="cs-task cs-act" data-i="${i}">${when(t)}<div class="cs-task-text"><strong>${esc(t.title)}</strong>${how(t) ? `<span>${esc(how(t))}</span>` : ''}${CaseTasks.paper(t)}<span class="cs-act-case">${CaseUI.icon(t.case.icon)}${caseLink(t)}</span></div>${CaseTasks.buttons(t)}</li>`);

  function bundle(list) {
    const { t } = list[0]; const key = `${t.kind}:${t.title}`;
    // names that differ say something; the same name twice does not
    const names = [...new Set(list.map((x) => x.t.case.title.split(' – ')[0]))]; const more = names.length - 2;
    const preview = names.length < 2 ? '' : `${names.slice(0, 2).join(', ')}${more > 0 ? ` und ${more} weitere` : ''}`;
    const rows = [...list].sort((a, b) => a.t.case.title.localeCompare(b.t.case.title, 'de'));
    return `<li class="cs-act-bundle"><details data-bundle="${esc(key)}" ${opened.has(key) ? 'open' : ''}><summary class="cs-act">${when(t)}<span class="cs-task-text"><strong>${esc(t.title)}</strong>${how(t) ? `<span>${esc(how(t))}</span>` : ''}${preview ? `<span class="cs-muted">${esc(preview)}</span>` : ''}</span><span class="cs-act-count">${list.length} Vorgänge</span></summary>
      <ul class="cs-list">${rows.map((x) => `<li class="cs-task cs-act" data-i="${x.i}">${x.t.due_on === t.due_on ? '<div class="cs-when"></div>' : when(x.t)}<div class="cs-task-text">${caseLink(x.t)}</div>${CaseTasks.buttons(x.t)}</li>`).join('')}</ul></details></li>`;
  }

  /** The same task three times or more becomes one block, at the place of its first one. */
  function lines(list) {
    const same = new Map();
    for (const x of list) { const key = ['assign', 'proposal'].includes(x.t.kind) ? x.i : `${x.t.kind}:${x.t.title}`; same.set(key, [...(same.get(key) || []), x]); }
    return [...same.values()].map((x) => (x.length >= BUNDLE_FROM ? bundle(x) : x.map(single).join(''))).join('');
  }

  function render(el, items, { go, done }) {
    // a matter without a case has no date yet, but it waits for a decision: its own block, right after what is due
    const asked = items.map((t, i) => ({ t, i })).filter((x) => x.t.kind === 'proposal');
    let rest = items.map((t, i) => ({ t, i })).filter((x) => x.t.kind !== 'proposal');
    const groups = GROUPS.map(([label, fits]) => { const hit = rest.filter((x) => fits(daysTo(x.t.due_on))); rest = rest.filter((x) => !hit.includes(x)); return [label, hit]; });
    groups.splice(2, 0, ['Neue Vorgänge vorgeschlagen', asked]);
    const shown = groups.filter(([, hit]) => hit.length);
    el.innerHTML = `<div class="cs-mine cs-actions-page">${shown.map(([label, hit]) => `<section><h2>${esc(label)} <span>${hit.length}</span></h2><ul class="cs-list cs-act-list">${lines(hit)}</ul></section>`).join('') || '<p class="cs-empty">Für dich ist nichts zu tun.</p>'}</div>`;
    // one filled button on the page: what comes first
    el.querySelector('.cs-act-list')?.querySelector(':scope > :first-child:not(.cs-act-bundle) .cs-do')?.classList.replace('cs-do', 'bh-btn-primary');
    el.querySelectorAll('[data-bundle]').forEach((d) => d.addEventListener('toggle', () => { if (d.open) opened.add(d.dataset.bundle); else opened.delete(d.dataset.bundle); }));
    CaseProposals.wire(el, items, { go, done });
    CaseTasks.wire(el, items, { numberOf: (t) => t.case.number, onPay: (n) => go(`/cases/c/${n}?from=actions&show=payment`), done });
  }

  return { render };
})();
