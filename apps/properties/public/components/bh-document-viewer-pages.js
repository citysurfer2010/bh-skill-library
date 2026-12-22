'use strict';
/** BHDocumentViewer: all pages below each other, drawn when they come near, freed when far away. Zoom, rotation, current page. */
(() => {
  const P = window.BHDocViewerParts = window.BHDocViewerParts || {};
  const PT = 96 / 72; // CSS pixels per PDF point at 100 %
  const MAX_PIXELS = 16_000_000; // iOS refuses larger canvases
  const STEPS = [0.25, 0.33, 0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

  async function build(v, gen) {
    const cur = v.cur;
    let sizes;
    if (cur.image) sizes = [{ w: cur.image.naturalWidth * 0.75, h: cur.image.naturalHeight * 0.75, rotate: 0 }];
    else {
      const proxies = await Promise.all(Array.from({ length: cur.pdf.numPages }, (_, i) => cur.pdf.getPage(i + 1)));
      sizes = proxies.map((page) => { const vp = page.getViewport({ scale: 1, rotation: 0 }); return { w: vp.width, h: vp.height, rotate: page.rotate, page }; });
    }
    if (v.dead || gen !== v.gen) return;
    v.content.textContent = '';
    cur.pages = sizes.map((s, i) => {
      const el = document.createElement('div');
      el.className = 'bhdv-page'; el.dataset.page = String(i + 1);
      el.setAttribute('aria-label', `Seite ${i + 1}`);
      v.content.appendChild(el);
      return { ...s, n: i + 1, el };
    });
    v.scroller.scrollTop = 0;
    layout(v);
    P.ui.thumbs(v);
  }

  const turned = (v, p) => (p.rotate + v.rotation) % 360;
  /** Size of a page in points as it stands on the screen */
  const size = (v, p) => (turned(v, p) % 180 ? { w: p.h, h: p.w } : { w: p.w, h: p.h });

  function scaleOf(v) {
    const pages = v.cur.pages;
    const room = Math.max(120, v.scroller.clientWidth - 24);
    const widest = Math.max(...pages.map((p) => size(v, p).w));
    const byWidth = room / (widest * PT);
    if (v.zoom === 'width') return byWidth;
    if (v.zoom === 'page') { const s = size(v, pages[(v.current || 1) - 1] || pages[0]); return Math.min(room / (s.w * PT), Math.max(120, v.scroller.clientHeight - 24) / (s.h * PT)); }
    return v.zoom;
  }

  /** Sizes the page boxes; an old drawing is stretched until the new one is ready */
  function layout(v) {
    if (!v.cur?.pages.length) return;
    v.scale = scaleOf(v);
    for (const p of v.cur.pages) {
      const s = size(v, p);
      p.el.style.width = `${Math.floor(s.w * PT * v.scale)}px`;
      p.el.style.height = `${Math.floor(s.h * PT * v.scale)}px`;
    }
    v.stamp = `${v.scale.toFixed(4)}:${v.rotation}`;
    P.ui.zoomLabel(v);
    schedule(v);
  }

  /** Keeps the spot in the middle of the view where it is while sizes change */
  function keepPlace(v, change) {
    const mid = v.scroller.scrollTop + v.scroller.clientHeight / 2;
    const p = v.cur?.pages.find((x) => x.el.offsetTop + x.el.offsetHeight >= mid);
    const at = p ? (mid - p.el.offsetTop) / p.el.offsetHeight : 0;
    change();
    layout(v);
    if (p) v.scroller.scrollTop = p.el.offsetTop + at * p.el.offsetHeight - v.scroller.clientHeight / 2;
  }

  const setZoom = (v, zoom) => { keepPlace(v, () => { v.zoom = typeof zoom === 'number' ? Math.max(0.2, Math.min(5, zoom)) : zoom; }); P.store.write(v); };
  const step = (v, dir) => { const s = v.scale || 1; const next = dir > 0 ? STEPS.find((x) => x > s * 1.02) : [...STEPS].reverse().find((x) => x < s * 0.98); if (next) setZoom(v, next); };
  const rotate = (v) => { keepPlace(v, () => { v.rotation = (v.rotation + 90) % 360; }); P.ui.thumbs(v); };

  function schedule(v) {
    if (v.frame) return;
    v.frame = requestAnimationFrame(() => { v.frame = 0; update(v); });
  }

  function update(v) {
    if (v.dead || !v.cur?.pages.length || !v.root.isConnected) return;
    const top = v.scroller.scrollTop; const height = v.scroller.clientHeight;
    if (!height) return;
    const pages = v.cur.pages;
    const mid = top + Math.min(height / 2, 200);
    let current = pages.find((p) => p.el.offsetTop + p.el.offsetHeight > mid) || pages[pages.length - 1];
    if (top + height >= v.scroller.scrollHeight - 2 && top > 0) current = pages[pages.length - 1];
    if (v.wanted && Math.abs(top - v.wantedTop) < 2) current = pages[v.wanted - 1]; else v.wanted = 0;
    if (current.n !== v.current) { v.current = current.n; P.ui.pageNumber(v); }
    for (const p of pages) if (p.canvas && (p.el.offsetTop > top + 4 * height || p.el.offsetTop + p.el.offsetHeight < top - 3 * height)) drop(p);
    draw(v);
  }

  /** One drawing at a time, the page closest to the view first */
  async function draw(v) {
    if (v.busy || v.dead || !v.cur?.pages.length) return;
    const top = v.scroller.scrollTop; const height = v.scroller.clientHeight;
    const near = v.cur.pages.filter((p) => p.stamp !== v.stamp && p.el.offsetTop < top + 2 * height && p.el.offsetTop + p.el.offsetHeight > top - height);
    if (!near.length) return;
    near.sort((a, b) => Math.abs(a.el.offsetTop - top) - Math.abs(b.el.offsetTop - top));
    v.busy = true;
    const p = near[0]; const stamp = v.stamp;
    try { await render(v, p, stamp); } catch (e) {
      if (e?.name !== 'RenderingCancelledException' && !v.cur?.disposed) { p.stamp = stamp; p.el.classList.add('is-failed'); }
    } finally {
      v.busy = false;
      if (!v.dead) schedule(v);
    }
  }

  async function render(v, p, stamp) {
    const cur = v.cur;
    const css = v.scale * PT;
    const s = size(v, p);
    const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_PIXELS / (s.w * css * s.h * css)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(s.w * css * ratio)); canvas.height = Math.max(1, Math.floor(s.h * css * ratio));
    if (cur.image) {
      paintImage(canvas, cur.image, v.rotation);
      swap(p, canvas); p.stamp = stamp;
      return;
    }
    const viewport = p.page.getViewport({ scale: css, rotation: turned(v, p) });
    p.task = p.page.render({ canvas, viewport, transform: ratio === 1 ? null : [ratio, 0, 0, ratio, 0, 0] });
    await p.task.promise;
    p.task = null;
    if (v.cur !== cur || v.stamp !== stamp) return;
    swap(p, canvas);
    await P.text.layer(v, p, viewport);
    if (v.cur === cur && p.canvas) p.stamp = stamp; // not when the page was freed meanwhile
  }

  function paintImage(canvas, img, rotation) {
    const ctx = canvas.getContext('2d');
    const side = rotation % 180 !== 0;
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    const w = side ? canvas.height : canvas.width; const h = side ? canvas.width : canvas.height;
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
  }

  function swap(p, canvas) {
    const old = p.canvas;
    p.canvas = canvas;
    if (old) { old.replaceWith(canvas); old.width = 0; } else p.el.prepend(canvas);
  }

  function drop(p) {
    p.task?.cancel(); p.task = null;
    p.text?.cancel(); p.text = null;
    if (p.canvas) { p.canvas.width = 0; p.canvas.height = 0; p.canvas = null; }
    p.layer = null; p.stamp = null;
    p.el.textContent = '';
    p.page?.cleanup();
  }

  function goTo(v, n) {
    const p = v.cur?.pages[Math.max(1, Math.min(v.cur.pages.length, Math.round(n) || 1)) - 1];
    if (!p) return;
    v.scroller.scrollTop = p.el.offsetTop - 8;
    v.wanted = p.n; v.wantedTop = v.scroller.scrollTop; v.current = p.n;
    P.ui.pageNumber(v);
    schedule(v);
  }

  function stop(v) {
    cancelAnimationFrame(v.frame); v.frame = 0; v.busy = false; v.wanted = 0;
    if (v.content) v.content.textContent = '';
  }

  P.pages = { build, layout, keepPlace, setZoom, step, rotate, schedule, goTo, drop, stop, turned, size, PT };
})();
