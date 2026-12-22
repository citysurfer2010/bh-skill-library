'use strict';
/** BHDocumentViewer: text layer over a page (marking and copying) and the text search. */
(() => {
  const P = window.BHDocViewerParts = window.BHDocViewerParts || {};

  async function layer(v, p, viewport) {
    p.text?.cancel();
    p.layer?.remove();
    const cur = v.cur;
    const div = document.createElement('div');
    div.className = 'bhdv-text';
    const source = await p.page.getTextContent();
    if (v.cur !== cur || !p.canvas) return;
    p.el.appendChild(div);
    p.layer = div;
    p.text = new cur.lib.TextLayer({ textContentSource: source, container: div, viewport });
    await p.text.render();
    // pdf.js hands size and stretch over as custom properties; written out here so the app stylesheets need no extra tokens
    const scale = viewport.scale;
    div.style.width = `${viewport.rawDims.pageWidth * scale}px`;
    div.style.height = `${viewport.rawDims.pageHeight * scale}px`;
    for (const span of p.text.textDivs) {
      const h = parseFloat(span.style.getPropertyValue('--font-height'));
      if (!h) continue;
      const x = parseFloat(span.style.getPropertyValue('--scale-x')) || 1;
      const turn = span.style.getPropertyValue('--rotate') || '0deg';
      span.style.fontSize = `${h * scale}px`;
      span.style.transform = `rotate(${turn}) scaleX(${x})`;
    }
    mark(v, p);
  }

  const fold = (s) => s.toLocaleLowerCase('de');

  /** Text of a page, with the place where every item starts */
  async function textOf(cur, p) {
    if (p.words) return p.words;
    const { items } = await p.page.getTextContent();
    let all = ''; const starts = [];
    for (const item of items) {
      if (item.str === undefined) continue;
      starts.push([all.length, item.str.length]);
      all += item.str + (item.hasEOL ? ' ' : '');
    }
    p.words = { all: fold(all), starts };
    return p.words;
  }

  async function find(v, query) {
    const cur = v.cur;
    const run = v.searchRun = (v.searchRun || 0) + 1;
    const q = fold(query.trim());
    v.hits = []; v.hit = -1; v.query = q;
    cur?.pages.forEach((p) => mark(v, p));
    if (!q || !cur?.pdf) { P.ui.hits(v, q ? 'Kein durchsuchbarer Text' : ''); return; }
    P.ui.hits(v, 'Suche …');
    let chars = 0;
    const hits = [];
    for (const p of cur.pages) {
      const { all } = await textOf(cur, p);
      if (run !== v.searchRun || v.cur !== cur) return;
      chars += all.length;
      for (let at = all.indexOf(q); at >= 0; at = all.indexOf(q, at + q.length)) hits.push({ page: p.n, at, end: at + q.length });
    }
    v.hits = hits;
    if (!hits.length) { P.ui.hits(v, chars ? 'Keine Treffer' : 'Kein durchsuchbarer Text'); return; }
    const first = hits.findIndex((h) => h.page >= v.current);
    select(v, first < 0 ? 0 : first);
  }

  function mark(v, p) {
    if (!p.text || !p.layer) return;
    const divs = p.text.textDivs; const strings = p.text.textContentItemsStr;
    for (const div of p.marked || []) { const i = divs.indexOf(div); if (i >= 0) div.textContent = strings[i]; }
    p.marked = [];
    const hits = (v.hits || []).filter((h) => h.page === p.n);
    if (!hits.length || !p.words) return;
    p.words.starts.forEach(([start, len], i) => {
      const inside = hits.filter((h) => h.at < start + len && h.end > start);
      if (!inside.length || !divs[i]) return;
      const str = strings[i];
      const nodes = []; let done = 0;
      for (const h of inside) {
        const a = Math.max(0, h.at - start); const b = Math.min(len, h.end - start);
        const m = document.createElement('mark');
        m.textContent = str.slice(a, b);
        if (v.hits[v.hit] === h) m.className = 'is-current';
        nodes.push(str.slice(done, a), m); done = b;
      }
      divs[i].replaceChildren(...nodes, str.slice(done));
      p.marked.push(divs[i]);
    });
  }

  function select(v, index) {
    if (!v.hits?.length) return;
    v.hit = (index + v.hits.length) % v.hits.length;
    const hit = v.hits[v.hit];
    P.ui.hits(v, `${v.hit + 1} von ${v.hits.length}`);
    if (v.current !== hit.page) P.pages.goTo(v, hit.page);
    v.cur.pages.forEach((p) => mark(v, p));
    reveal(v, v.searchRun, hit, 0);
  }

  /** The page may still be drawing: waits for the mark and scrolls only the viewer, never the page around it */
  function reveal(v, run, hit, tries) {
    if (v.dead || run !== v.searchRun || v.hits[v.hit] !== hit) return;
    const m = v.content.querySelector('mark.is-current');
    if (!m) { if (tries < 40) setTimeout(() => reveal(v, run, hit, tries + 1), 100); else P.pages.goTo(v, hit.page); return; }
    const box = v.scroller.getBoundingClientRect(); const r = m.getBoundingClientRect();
    if (r.top < box.top + 40 || r.bottom > box.bottom - 40) v.scroller.scrollTop += r.top - box.top - box.height / 3;
    if (r.left < box.left || r.right > box.right) v.scroller.scrollLeft += r.left - box.left - 24;
    P.pages.schedule(v);
  }

  function reset(v) {
    v.searchRun = (v.searchRun || 0) + 1;
    v.hits = []; v.hit = -1; v.query = '';
    if (v.searchInput) { v.searchInput.value = ''; P.ui.hits(v, ''); }
  }

  P.text = { layer };
  P.search = { find, select, mark, reset };
})();
