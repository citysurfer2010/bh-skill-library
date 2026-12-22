'use strict';
/** BHDocumentViewer: markup, toolbar with icons, state of the controls. */
(() => {
  const P = window.BHDocViewerParts = window.BHDocViewerParts || {};
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = {
    thumbs: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18M5 8h2M5 12h2M5 16h2"/>'),
    out: svg('<path d="M5 12h14"/>'), in: svg('<path d="M12 5v14M5 12h14"/>'),
    width: svg('<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4M3 3v2M21 3v2M3 19v2M21 19v2"/>'),
    page: svg('<rect x="6" y="3" width="12" height="18" rx="1.5"/><path d="M9 8h6M9 12h6M9 16h4"/>'),
    search: svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>'),
    rotate: svg('<path d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7"/>'),
    full: svg('<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>'),
    print: svg('<path d="M7 9V3h10v6M7 17H4V9h16v8h-3"/><rect x="7" y="14" width="10" height="7"/>'),
    download: svg('<path d="M12 4v11M7 10l5 5 5-5M4 20h16"/>'),
    prev: svg('<path d="M18 15l-6-6-6 6"/>'), next: svg('<path d="M6 9l6 6 6-6"/>'), close: svg('<path d="M18 6L6 18M6 6l12 12"/>'),
  };
  const btn = (act, title, extra = '') => `<button type="button" class="bhdv-btn${extra}" data-act="${act}" title="${title}" aria-label="${title}">${ICON[act.replace('find-', '')] || ''}</button>`;

  function build(v, host) {
    const root = document.createElement('div');
    root.className = 'bhdv'; root.tabIndex = 0;
    root.setAttribute('role', 'group'); root.setAttribute('aria-label', 'Dokumentanzeige');
    root.innerHTML = `${v.docs.length < 2 ? '' : `<div class="bhdv-docs" role="tablist" aria-label="Dokumente">${v.docs.map((d, i) => `<button type="button" role="tab" class="bhdv-tab" data-doc="${i}" title="${esc(d.title)}">${esc(d.title)}</button>`).join('')}</div>`}
      <div class="bhdv-bar" role="toolbar" aria-label="Anzeige">
        <div class="bhdv-group">${btn('thumbs', 'Seitenübersicht')}<label class="bhdv-pages"><input class="bhdv-num" type="text" inputmode="numeric" value="1" aria-label="Seite" title="Seite wählen"><span class="bhdv-total">von 1</span></label></div>
        <div class="bhdv-group">${btn('out', 'Verkleinern')}<span class="bhdv-zoom" aria-live="polite"></span>${btn('in', 'Vergrößern')}${btn('width', 'Auf Breite')}${btn('page', 'Ganze Seite')}</div>
        <div class="bhdv-group bhdv-end">${btn('search', 'Im Text suchen')}${btn('rotate', 'Drehen')}${btn('full', 'Vollbild')}${btn('print', 'Drucken')}${btn('download', 'Herunterladen')}</div>
      </div>
      <div class="bhdv-find" role="search" hidden><input class="bhdv-query" type="search" placeholder="Im Dokument suchen" aria-label="Im Dokument suchen" enterkeyhint="search"><span class="bhdv-hits" aria-live="polite"></span>${btn('find-prev', 'Vorheriger Treffer')}${btn('find-next', 'Nächster Treffer')}${btn('find-close', 'Suche schließen')}</div>
      <div class="bhdv-main"><nav class="bhdv-thumbs" aria-label="Seitenübersicht" hidden></nav><div class="bhdv-scroll" tabindex="0"><div class="bhdv-content"></div></div><div class="bhdv-note" role="status" hidden></div></div>`;
    host.appendChild(root);
    const q = (s) => root.querySelector(s);
    Object.assign(v, { root, bar: q('.bhdv-bar'), scroller: q('.bhdv-scroll'), content: q('.bhdv-content'), rail: q('.bhdv-thumbs'), note: q('.bhdv-note'),
      findBar: q('.bhdv-find'), searchInput: q('.bhdv-query'), hitsText: q('.bhdv-hits'), numInput: q('.bhdv-num') });
  }

  function note(v, html) { v.note.innerHTML = html; v.note.hidden = !html; }
  const enable = (v, on) => v.root.querySelectorAll('.bhdv-bar button, .bhdv-bar input').forEach((b) => { b.disabled = !on; });

  function setDocument(v) {
    v.root.querySelectorAll('.bhdv-tab').forEach((t, i) => { t.setAttribute('aria-selected', String(i === v.index)); t.tabIndex = i === v.index ? 0 : -1; });
    v.findBar.hidden = true;
    v.rail.textContent = ''; v.rail.hidden = true;
    enable(v, false);
    const n = v.docs[v.index].pages;
    v.root.querySelector('.bhdv-total').textContent = n ? `von ${n}` : '';
    v.numInput.value = '1'; v.root.querySelector('.bhdv-zoom').textContent = '';
    note(v, '<span class="bhdv-spin" aria-hidden="true"></span><p>Dokument wird geladen …</p>');
  }

  function ready(v) {
    note(v, '');
    enable(v, true);
    const n = v.cur.pages.length;
    v.root.querySelector('.bhdv-total').textContent = `von ${n}`;
    v.root.querySelector('[data-act="search"]').disabled = !v.cur.pdf;
    v.root.querySelector('[data-act="thumbs"]').disabled = n < 2;
    pageNumber(v);
    thumbs(v);
  }

  function fail(v, message) {
    note(v, `<p class="bhdv-error">${esc(message)}</p><a class="bhdv-open" href="${esc(v.docs[v.index].url)}" target="_blank" rel="noopener">Datei öffnen</a>`);
    v.content.textContent = '';
  }

  function pageNumber(v) {
    if (document.activeElement !== v.numInput) v.numInput.value = String(v.current || 1);
    v.rail.querySelectorAll('.bhdv-thumb').forEach((t, i) => {
      const on = i + 1 === v.current;
      t.classList.toggle('is-current', on);
      if (!on) return;
      t.setAttribute('aria-current', 'page');
      if (t.offsetTop < v.rail.scrollTop || t.offsetTop + t.offsetHeight > v.rail.scrollTop + v.rail.clientHeight) v.rail.scrollTop = t.offsetTop - 8;
    });
  }

  function zoomLabel(v) {
    v.root.querySelector('.bhdv-zoom').textContent = `${Math.round(v.scale * 100)} %`;
    v.root.querySelector('[data-act="width"]').setAttribute('aria-pressed', String(v.zoom === 'width'));
    v.root.querySelector('[data-act="page"]').setAttribute('aria-pressed', String(v.zoom === 'page'));
  }

  const hits = (v, text) => { v.hitsText.textContent = text; };

  /** Small pictures of the pages; each is drawn when it scrolls into the list */
  function thumbs(v) {
    const n = v.cur?.pages.length || 0;
    const show = v.thumbs && n > 1;
    v.root.querySelector('[data-act="thumbs"]').setAttribute('aria-pressed', String(show));
    v.thumbWatch?.disconnect(); v.thumbWatch = null;
    v.rail.textContent = '';
    if (show !== !v.rail.hidden) P.pages.keepPlace(v, () => { v.rail.hidden = !show; }); else v.rail.hidden = !show;
    if (!show) return;
    const watch = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { watch.unobserve(e.target); paintThumb(v, v.cur?.pages[e.target.dataset.go - 1], e.target); } }), { root: v.rail, rootMargin: '200px' });
    v.thumbWatch = watch;
    for (const p of v.cur.pages) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'bhdv-thumb'; b.dataset.go = String(p.n);
      b.title = `Seite ${p.n}`; b.setAttribute('aria-label', `Seite ${p.n}`);
      const s = P.pages.size(v, p);
      b.innerHTML = `<span class="bhdv-paper"></span><span>${p.n}</span>`;
      b.firstChild.style.height = `${Math.round((88 * s.h) / s.w)}px`;
      v.rail.appendChild(b);
      watch.observe(b);
    }
    pageNumber(v);
  }

  async function paintThumb(v, p, el) {
    const cur = v.cur;
    if (!p || !cur) return;
    const s = P.pages.size(v, p);
    const ratio = window.devicePixelRatio || 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(88 * ratio); canvas.height = Math.round((88 * ratio * s.h) / s.w);
    try {
      if (cur.image) { const c = canvas.getContext('2d'); c.drawImage(cur.image, 0, 0, canvas.width, canvas.height); } else {
        await p.page.render({ canvas, viewport: p.page.getViewport({ scale: canvas.width / s.w, rotation: P.pages.turned(v, p) }) }).promise;
      }
    } catch { return; }
    if (v.cur === cur && el.isConnected) el.firstChild.replaceChildren(canvas);
  }

  P.ui = { build, setDocument, ready, fail, pageNumber, zoomLabel, hits, thumbs };
})();
