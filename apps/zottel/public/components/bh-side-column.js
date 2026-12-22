'use strict';
/**
 * BHSideColumn — makes a right column that is part of the page draggable, with the limits and keys of BHSideDrawer
 * (source: skills/bh-ui-modules). The page decides what a width means, for example as a grid column.
 *   const grip = BHSideColumn.attach({ column, storageKey, min?, onWidth: (px) => … })   px null: the width of the stylesheet
 * The parent of the column needs position: relative. min (360 px) to 80 % of the window, the rest keeps at least 240 px.
 * Remembered per storageKey and app; double click or Enter puts the stylesheet width back; no grip up to 720 px.
 */
var BHSideColumnModul = (typeof window !== 'undefined' && window.BHSideColumn) ? window.BHSideColumn : (() => {
  const CSS = `
.bh-sc-grip { position: absolute; width: 10px; margin-left: -5px; cursor: col-resize; z-index: 2; touch-action: none; }
.bh-sc-grip::after { content: ''; position: absolute; top: 50%; left: 3px; width: 4px; height: 44px; margin-top: -22px; border-radius: 4px; background: var(--bh-border-mid); opacity: .6; }
.bh-sc-grip:hover::after, .bh-sc-grip:focus-visible::after { opacity: 1; }
@media (max-width: 720px) { .bh-sc-grip { display: none; } }`;
  const MIN = 360; const STEP = 24; const REST = 240;

  function attach({ column, storageKey, onWidth, min = MIN }) {
    if (!document.getElementById('bh-side-column-css')) { const s = document.createElement('style'); s.id = 'bh-side-column-css'; s.textContent = CSS; document.head.appendChild(s); }
    const parent = column.parentElement;
    const key = `${storageKey}${window.APP_BASE ? `@${window.APP_BASE}` : ''}`;
    const narrow = window.matchMedia('(max-width: 720px)');
    const max = () => Math.max(min, Math.min(Math.floor(window.innerWidth * 0.8), parent.clientWidth - REST));
    const clamp = (w) => Math.max(min, Math.min(max(), Math.round(w)));
    const read = () => { try { return Number(localStorage.getItem(key)) || 0; } catch { return 0; } };
    const save = (w) => { try { if (w) localStorage.setItem(key, String(w)); else localStorage.removeItem(key); } catch { /* private mode */ } };
    const grip = document.createElement('div');
    grip.className = 'bh-sc-grip'; grip.tabIndex = 0;
    grip.setAttribute('role', 'separator'); grip.setAttribute('aria-orientation', 'vertical'); grip.setAttribute('aria-label', 'Breite ändern'); grip.title = 'Breite ändern (Doppelklick setzt zurück)';
    parent.appendChild(grip);
    const place = () => {
      Object.assign(grip.style, { left: `${column.offsetLeft}px`, top: `${column.offsetTop}px`, height: `${column.offsetHeight}px` });
      grip.setAttribute('aria-valuemin', String(min)); grip.setAttribute('aria-valuemax', String(max())); grip.setAttribute('aria-valuenow', String(column.offsetWidth));
    };
    const apply = (w) => { onWidth(w && !narrow.matches ? clamp(w) : null); place(); };
    const set = (w) => { apply(w); save(w ? clamp(w) : 0); };

    grip.addEventListener('pointerdown', (e) => {
      e.preventDefault(); grip.setPointerCapture(e.pointerId);
      const right = column.getBoundingClientRect().right;
      let width = 0;
      const move = (ev) => { width = clamp(right - ev.clientX); apply(width); };
      const up = () => { grip.removeEventListener('pointermove', move); if (width) save(width); };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up, { once: true });
      grip.addEventListener('pointercancel', up, { once: true });
    });
    grip.addEventListener('dblclick', () => set(0));
    grip.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); set(0); return; }
      const next = { ArrowLeft: column.offsetWidth + STEP, ArrowRight: column.offsetWidth - STEP, Home: max(), End: min }[e.key];
      if (next === undefined) return;
      e.preventDefault(); set(clamp(next));
    });

    let size = '';
    const watch = new ResizeObserver(() => {
      if (!column.isConnected) { destroy(); return; }
      const now = `${parent.clientWidth}:${parent.clientHeight}`;
      if (now !== size) { size = now; apply(read()); } else place();
    });
    function destroy() { watch.disconnect(); grip.remove(); }
    watch.observe(parent); watch.observe(column);
    apply(read());
    return { destroy };
  }

  return { attach, MIN };
})();
if (typeof window !== 'undefined') window.BHSideColumn = BHSideColumnModul;
