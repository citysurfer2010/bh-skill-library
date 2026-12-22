'use strict';
/** BHDocumentViewer: clicks, keyboard, two-finger zoom, full screen, size changes, print and download. */
(() => {
  const P = window.BHDocViewerParts = window.BHDocViewerParts || {};

  const nameOf = (cur) => {
    const ext = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png' }[cur.type];
    const name = String(cur.doc.fileName || cur.doc.title || 'Dokument').replace(/[/\\:*?"<>|]+/g, ' ').trim() || 'Dokument';
    return name.toLowerCase().endsWith(ext) || (ext === '.jpg' && /\.jpeg$/i.test(name)) ? name : name + ext;
  };

  function download(v) {
    const a = document.createElement('a');
    a.href = v.cur.blobUrl; a.download = nameOf(v.cur);
    document.body.appendChild(a); a.click(); a.remove();
  }

  /** Phones have no print of an embedded PDF: there the file opens and is printed from the system viewer */
  function print(v) {
    if (window.matchMedia('(pointer: coarse)').matches) { window.open(v.cur.blobUrl, '_blank'); return; }
    v.printFrame?.remove();
    const frame = document.createElement('iframe');
    frame.className = 'bhdv-print'; frame.title = 'Druckansicht';
    const image = !!v.cur.image;
    frame.addEventListener('load', () => {
      const w = frame.contentWindow;
      if (image) { const img = w.document.createElement('img'); img.style.maxWidth = '100%'; img.src = v.cur.blobUrl; img.onload = () => w.print(); w.document.body.appendChild(img); return; }
      try { w.focus(); w.print(); } catch { window.open(v.cur.blobUrl, '_blank'); }
    }, { once: true });
    frame.src = image ? 'about:blank' : v.cur.blobUrl;
    v.root.appendChild(frame);
    v.printFrame = frame;
  }

  function fullscreen(v, on) {
    const active = document.fullscreenElement === v.root || v.root.classList.contains('bhdv-full');
    const next = on === undefined ? !active : on;
    if (next === active) return;
    const fallback = () => v.root.classList.add('bhdv-full');
    if (next) { if (v.root.requestFullscreen) v.root.requestFullscreen().catch(fallback); else fallback(); } else {
      v.root.classList.remove('bhdv-full');
      if (document.fullscreenElement === v.root) document.exitFullscreen().catch(() => {});
    }
  }

  function search(v, open) {
    if (!v.cur?.pdf) return;
    v.findBar.hidden = !open;
    if (open) { v.searchInput.focus(); v.searchInput.select(); } else { P.search.reset(v); v.cur.pages.forEach((p) => P.search.mark(v, p)); v.scroller.focus({ preventScroll: true }); }
  }

  const ACTIONS = {
    thumbs: (v) => { v.thumbs = !v.thumbs; P.store.write(v); P.ui.thumbs(v); },
    out: (v) => P.pages.step(v, -1), in: (v) => P.pages.step(v, 1),
    width: (v) => P.pages.setZoom(v, 'width'), page: (v) => P.pages.setZoom(v, 'page'),
    search: (v) => search(v, v.findBar.hidden), rotate: (v) => P.pages.rotate(v), full: (v) => fullscreen(v), print, download,
    'find-prev': (v) => P.search.select(v, v.hit - 1), 'find-next': (v) => P.search.select(v, v.hit + 1), 'find-close': (v) => search(v, false),
  };

  function onKey(v, e) {
    const inField = e.target.matches('input');
    if (e.key === 'Escape') {
      if (!v.findBar.hidden) search(v, false); else if (v.root.classList.contains('bhdv-full') || document.fullscreenElement === v.root) fullscreen(v, false); else return;
      e.preventDefault(); return;
    }
    if (!v.cur?.pages.length) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && v.cur.pdf) { e.preventDefault(); search(v, true); return; }
    if (e.key === 'Enter' && e.target === v.searchInput) { e.preventDefault(); clearTimeout(v.typing); if (v.hits?.length && v.query === v.searchInput.value.trim().toLocaleLowerCase('de')) P.search.select(v, v.hit + (e.shiftKey ? -1 : 1)); else P.search.find(v, v.searchInput.value); return; }
    if (inField || e.ctrlKey || e.metaKey || e.altKey) return;
    const act = { '+': 'in', '=': 'in', '-': 'out', 0: 'width', r: 'rotate' }[e.key];
    if (act) { e.preventDefault(); ACTIONS[act](v); return; }
    if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); P.pages.goTo(v, e.key === 'Home' ? 1 : v.cur.pages.length); }
    if (e.key === 'ArrowRight' && v.scroller.scrollWidth <= v.scroller.clientWidth) { e.preventDefault(); P.pages.goTo(v, v.current + 1); }
    if (e.key === 'ArrowLeft' && v.scroller.scrollWidth <= v.scroller.clientWidth) { e.preventDefault(); P.pages.goTo(v, v.current - 1); }
  }

  /** Two fingers: the pages are stretched while the fingers move and drawn sharp when they let go */
  function pinch(v, on) {
    let start = null;
    const gap = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    on(v.scroller, 'touchstart', (e) => {
      if (e.touches.length !== 2 || !v.cur?.pages.length) return;
      const box = v.scroller.getBoundingClientRect();
      const x = (e.touches[0].clientX + e.touches[1].clientX) / 2 - box.left; const y = (e.touches[0].clientY + e.touches[1].clientY) / 2 - box.top;
      start = { gap: gap(e.touches), factor: 1, x, y, left: v.scroller.scrollLeft + x, top: v.scroller.scrollTop + y };
      v.content.style.transformOrigin = `${start.left}px ${start.top}px`;
    }, { passive: true });
    on(v.scroller, 'touchmove', (e) => {
      if (!start || e.touches.length !== 2) return;
      e.preventDefault();
      start.factor = Math.max(0.25, Math.min(4, gap(e.touches) / (start.gap || 1)));
      v.content.style.transform = `scale(${start.factor})`;
    }, { passive: false });
    const end = () => {
      if (!start) return;
      const s = start; start = null;
      v.content.style.transform = '';
      if (Math.abs(s.factor - 1) < 0.05) return;
      const before = v.scale;
      P.pages.setZoom(v, before * s.factor);
      const real = v.scale / before;
      v.scroller.scrollLeft = s.left * real - s.x; v.scroller.scrollTop = s.top * real - s.y;
    };
    on(v.scroller, 'touchend', end); on(v.scroller, 'touchcancel', end);
  }

  function bind(v) {
    const on = (el, type, fn, opts) => { el.addEventListener(type, fn, opts); v.cleanups.push(() => el.removeEventListener(type, fn, opts)); };
    on(v.root, 'click', (e) => {
      const b = e.target.closest('button');
      if (!b || b.disabled) return;
      if (b.dataset.doc !== undefined) { if (Number(b.dataset.doc) !== v.index) v.show(Number(b.dataset.doc)); } else if (b.dataset.go) {
        const covers = getComputedStyle(v.rail).position === 'absolute'; // narrow: the overview lies over the pages and makes way
        P.pages.goTo(v, Number(b.dataset.go));
        if (covers) ACTIONS.thumbs(v);
      } else if (ACTIONS[b.dataset.act]) ACTIONS[b.dataset.act](v);
    });
    on(v.root, 'keydown', (e) => {
      const tab = e.target.closest('.bhdv-tab');
      if (tab && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) { e.preventDefault(); const next = (v.index + (e.key === 'ArrowRight' ? 1 : -1) + v.docs.length) % v.docs.length; v.show(next); v.root.querySelectorAll('.bhdv-tab')[next].focus(); return; }
      onKey(v, e);
    });
    on(v.numInput, 'change', () => { P.pages.goTo(v, Number(v.numInput.value)); v.numInput.value = String(v.current); });
    on(v.numInput, 'keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); v.numInput.blur(); P.pages.goTo(v, Number(v.numInput.value)); } });
    on(v.numInput, 'blur', () => P.ui.pageNumber(v));
    on(v.numInput, 'focus', () => v.numInput.select());
    on(v.searchInput, 'input', () => { clearTimeout(v.typing); v.typing = setTimeout(() => P.search.find(v, v.searchInput.value), 250); });
    on(v.scroller, 'scroll', () => { v.scrollTop = v.scroller.scrollTop; P.pages.schedule(v); }, { passive: true });
    on(v.scroller, 'wheel', (e) => { if (!e.ctrlKey || !v.cur?.pages.length) return; e.preventDefault(); P.pages.setZoom(v, v.scale * Math.exp(-e.deltaY / 300)); }, { passive: false });
    pinch(v, on);
    let width = 0; let height = 0;
    const watch = new ResizeObserver(() => {
      if (!v.root.isConnected) { v.destroy(); return; } // the page replaced the host: free worker and canvases
      const { clientWidth: w, clientHeight: h } = v.scroller;
      if (w === width && h === height) return;
      width = w; height = h;
      if (w && v.cur?.pages.length) { if (v.zoom === 'width' || v.zoom === 'page') P.pages.keepPlace(v, () => {}); else P.pages.schedule(v); }
    });
    watch.observe(v.root); watch.observe(v.scroller);
    v.cleanups.push(() => { watch.disconnect(); v.thumbWatch?.disconnect(); clearTimeout(v.typing); v.printFrame?.remove(); });
  }

  P.input = { bind };
})();
