'use strict';
/** "Meine": what the person has to do, the urgent ones first. */
window.CaseMine = (() => {
  const esc = (s) => CaseUI.esc(s);
  const GROUPS = [['Überfällig', (c) => c.due_class === 'overdue'], ['In den nächsten 7 Tagen fällig', (c) => c.due_class === 'soon'],
    ['Wiedervorlage', (c) => CaseUI.remind(c)], ['Weitere', () => true]];

  function render(el, items, meta, { onMove }) {
    let rest = items;
    const groups = GROUPS.map(([label, fits]) => { const hit = rest.filter(fits); rest = rest.filter((c) => !fits(c)); return [label, hit]; }).filter(([, hit]) => hit.length);
    el.innerHTML = `<div class="cs-mine">${groups.map(([label, hit]) => `<section><h2>${esc(label)} <span>${hit.length}</span></h2><div class="cs-grid">${hit.map((c) => CaseCard.html(c, { from: 'mine' })).join('')}</div></section>`).join('')
      || '<p class="cs-empty">Für dich ist nichts offen.</p>'}</div>`;
    CaseCard.mountStatus(el, items, meta, onMove);
  }

  return { render };
})();
