'use strict';
/** Messages of a conversation as HTML, and open card editors that survive a redraw. */
window.ZottelLog = (() => {
  const esc = (s) => AppShell.esc(s);
  const fileRow = (names) => (names?.length ? `<p class="zt-sent-files">${names.map((n) => `<span>${esc(n)}</span>`).join('')}</p>` : '');
  const bubble = (role, content, trail = [], files = []) => `<div class="zt-msg zt-msg--${role}">${role === 'assistant' ? `<span class="zt-face">${ZottelFigure.html('idle')}</span><div class="zt-body">${ZottelThinking.trailHtml(trail, esc)}` : ''}<div class="zt-bubble">${role === 'user' ? `${content ? `<p>${esc(content).replace(/\n/g, '<br>')}</p>` : ''}${fileRow(files)}` : ZottelText.render(content)}</div>${role === 'assistant' ? '</div>' : ''}</div>`;
  /** Where Zottel looked before each answer, read from the stored tool results. */
  function withTrails(messages) {
    let trail = []; const out = [];
    for (const m of messages) {
      if (m.role === 'user') trail = [];
      if (m.role === 'tool') {
        const parts = m.content.split(/^(?=## [a-z]+_\w+$)/m);
        const batch = parts.length > 1 || /^## [a-z]+_\w+$/m.test(parts[0]) ? parts.map((x) => [/^## ([a-z]+_\w+)/.exec(x)?.[1], /^.*\nFehler:/.test(x)]) : [[m.tool_name, m.content.startsWith('Fehler:')]];
        for (const [name, failed] of batch) if (name && ZottelCards.known(name)) trail = ZottelThinking.trailAdd(trail, ZottelCards.area(name), failed);
      } else if (m.content || m.files) { out.push({ at: m.created_at, html: bubble(m.role, m.content, trail, m.files) }); if (m.role === 'assistant') trail = []; }
    }
    return out;
  }
  const openEditors = (log) => { return [...log.querySelectorAll('.zt-editor:not([hidden])')].map((box) => ({ id: box.closest('.zt-card').dataset.cardId, values: ZottelCards.edits(box.closest('.zt-card')), field: box.contains(document.activeElement) ? document.activeElement.dataset.edit : null, at: document.activeElement.selectionStart })); };
  function restoreEditors(log, editors) {
    for (const e of editors) {
      const section = log.querySelector(`.zt-card--open[data-card-id="${CSS.escape(e.id)}"]`); if (!section) continue;
      ZottelCards.toggle(section.querySelector('[data-edit-card]'));
      section.querySelectorAll('[data-edit]').forEach((f) => { f.value = e.values[f.dataset.edit] ?? f.value; });
      const field = e.field && section.querySelector(`[data-edit="${CSS.escape(e.field)}"]`);
      if (field) { field.focus({ preventScroll: true }); field.setSelectionRange?.(e.at, e.at); } else document.activeElement?.blur?.();
    }
  }

  return { bubble, withTrails, openEditors, restoreEditors };
})();
