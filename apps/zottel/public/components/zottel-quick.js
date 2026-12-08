'use strict';
/** Start page buttons: the person's standard queries first, the general examples fill up to three. */
window.ZottelQuick = (() => {
  const esc = (s) => AppShell.esc(s);
  const MAX = 6;
  const button = (text, query) => `<button type="button" class="bh-btn${query ? ' zt-quick' : ''}" data-suggest="${esc(query ? query.prompt : text)}"${query ? ` data-query="${esc(query.id)}" title="${esc(query.prompt)}"` : ''}>${esc(query ? query.title : text)}</button>`;
  const html = (queries, examples) => [...queries.slice(0, MAX).map((q) => button(null, q)), ...examples.slice(0, Math.max(0, 3 - queries.length)).map((t) => button(t))].join('');

  /** Shows the examples at once and swaps in the saved queries when they arrive. */
  function fill(box, examples) {
    if (!box) return;
    box.innerHTML = html([], examples);
    ZottelChat.api('GET', '/queries').then(({ queries }) => { if (box.isConnected && queries.length) box.innerHTML = html(queries, examples); }).catch(() => {});
  }
  return { fill, html };
})();
