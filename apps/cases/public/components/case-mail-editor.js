'use strict';
/**
 * The text of a mail as it will arrive, changed in place: bold, italic, underlined, lists, link.
 *   const editor = CaseMailEditor.mount(host, { html, label }) → { value(), empty() }   value() is undefined while nothing was changed
 * html is cleaned by the server before and after; what is pasted is cleaned here.
 */
window.CaseMailEditor = (() => {
  const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const TOOLS = [
    ['bold', 'Fett', svg('<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zM7 12h7a3.5 3.5 0 0 1 0 7H7z"/>')], ['italic', 'Kursiv', svg('<path d="M11 5h6M7 19h6M14 5l-4 14"/>')],
    ['underline', 'Unterstrichen', svg('<path d="M7 4v7a5 5 0 0 0 10 0V4M5 20h14"/>')],
    ['insertUnorderedList', 'Aufzählung', svg('<path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/>')], ['insertOrderedList', 'Nummerierte Liste', svg('<path d="M10 6h11M10 12h11M10 18h11M4 4v5M3 9h2M3 15h3l-3 4h3"/>')],
    ['link', 'Link', svg('<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>')],
    ['removeFormat', 'Formatierung entfernen', svg('<path d="M5 5h13M11.5 5L9 19M15 15l5 5M20 15l-5 5"/>')], ['undo', 'Rückgängig', svg('<path d="M4 9h10a6 6 0 0 1 0 12H9M4 9l4-4M4 9l4 4"/>')],
  ];
  const STATE = ['bold', 'italic', 'underline', 'insertUnorderedList', 'insertOrderedList'];
  const KEEP = new Set('P DIV BR STRONG B EM I U S UL OL LI A BLOCKQUOTE H1 H2 H3 H4 HR PRE CODE TABLE THEAD TBODY TR TH TD'.split(' '));

  function clean(root) {
    const copy = document.createElement('div');
    const walk = (from, to) => from.childNodes.forEach((n) => {
      if (n.nodeType === 3) { to.append(n.data); return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE|HEAD|TITLE|META|LINK|SVG)$/i.test(n.tagName)) return;
      if (!KEEP.has(n.tagName)) { walk(n, to); return; }
      const el = document.createElement(n.tagName); const href = n.tagName === 'A' ? n.getAttribute('href') || '' : '';
      if (/^(https?:\/\/|mailto:|tel:)/i.test(href)) el.setAttribute('href', href);
      to.append(el); walk(n, el);
    });
    walk(root, copy);
    return copy.innerHTML;
  }

  function mount(host, { html, label }) {
    host.classList.add('cs-editor');
    host.innerHTML = `<div class="cs-editor-bar" role="toolbar" aria-label="Formatierung">${TOOLS.map(([cmd, name, icon]) => `<button type="button" data-cmd="${cmd}" title="${name}" aria-label="${name}"${STATE.includes(cmd) ? ' aria-pressed="false"' : ''}>${icon}</button>`).join('')}</div>
      <div class="cs-editor-link" hidden><input class="bh-input" inputmode="url" placeholder="https://…" aria-label="Adresse des Links" autocomplete="off"><button type="button" class="bh-btn" data-link>Einfügen</button></div>
      <div class="cs-editor-text cs-mail-html" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${label}">${html}</div>`;
    const body = host.querySelector('.cs-editor-text'); const link = host.querySelector('.cs-editor-link'); const input = link.querySelector('input');
    let touched = false; let range = null;
    const inside = () => { const s = getSelection(); return s.rangeCount && body.contains(s.anchorNode) ? s : null; };
    const states = () => STATE.forEach((cmd) => host.querySelector(`[data-cmd="${cmd}"]`).setAttribute('aria-pressed', String(document.queryCommandState(cmd))));
    const onSelection = () => { if (!host.isConnected) document.removeEventListener('selectionchange', onSelection); else if (inside()) states(); };
    document.addEventListener('selectionchange', onSelection);

    function run(cmd, value) { body.focus(); document.execCommand(cmd, false, value); states(); }
    function toggleLink() {
      const s = inside(); range = s ? s.getRangeAt(0).cloneRange() : null;
      link.hidden = !link.hidden;
      if (!link.hidden) { input.value = s?.anchorNode.parentElement.closest('a')?.getAttribute('href') || ''; input.focus(); }
    }
    function addLink() {
      let url = input.value.trim(); if (!url) { link.hidden = true; body.focus(); return; }
      if (!/^(https?:\/\/|mailto:|tel:)/i.test(url)) url = /^[^\s/]+@[^\s/]+$/.test(url) ? `mailto:${url}` : `https://${url}`;
      body.focus(); const s = getSelection();
      if (range) { s.removeAllRanges(); s.addRange(range); } else { s.selectAllChildren(body); s.collapseToEnd(); }
      if (s.isCollapsed) { const a = document.createElement('a'); a.href = url; a.textContent = url.replace(/^(https?:\/\/|mailto:|tel:)/, ''); run('insertHTML', a.outerHTML); } else run('createLink', url);
      link.hidden = true;
    }

    const bar = host.querySelector('.cs-editor-bar');
    bar.addEventListener('mousedown', (e) => e.preventDefault()); // the selection in the text stays
    bar.addEventListener('click', (e) => { const cmd = e.target.closest('[data-cmd]')?.dataset.cmd; if (cmd === 'link') toggleLink(); else if (cmd) run(cmd); });
    link.querySelector('[data-link]').addEventListener('click', addLink);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); addLink(); } });
    body.addEventListener('focus', () => document.execCommand('defaultParagraphSeparator', false, 'p'));
    body.addEventListener('input', () => { touched = true; });
    body.addEventListener('click', (e) => { if (e.target.closest('a')) e.preventDefault(); });
    body.addEventListener('paste', (e) => {
      const rich = e.clipboardData.getData('text/html'); if (!rich) return;
      e.preventDefault(); document.execCommand('insertHTML', false, clean(new DOMParser().parseFromString(rich, 'text/html').body));
    });
    return { value: () => (touched ? clean(body) : undefined), empty: () => !body.innerText.trim(), focus: () => body.focus() };
  }

  return { mount };
})();
