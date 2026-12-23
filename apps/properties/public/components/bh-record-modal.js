'use strict';
/**
 * BHRecordModal — a large dialog for one record on the native <dialog>: fixed head and foot, the body scrolls; from 1100 px
 * nearly the whole screen, below that full screen (phone upright and sideways). Small dialogs (BHModal) open above it and close only themselves.
 * Closing is the caller's: Esc, the backdrop and the close button only call onClose (the address decides what is open).
 *   const m = BHRecordModal.open({ onClose(), onCopy?() })
 *   m.head, m.body, m.foot (elements to fill; the head needs an element with id "bh-rm-title") · m.nav({ position, prev, next }) · m.destroy()
 */
window.BHRecordModal = (() => {
  const CSS = `
.bh-rm { box-sizing: border-box; width: 100vw; width: 100dvw; max-width: none; height: 100vh; height: 100dvh; max-height: none; margin: 0; padding: 0; overflow: hidden; border: 0; background: var(--bh-surface); color: var(--bh-text); box-shadow: var(--bh-shadow-md); }
.bh-rm[open] { display: flex; flex-direction: column; }
.bh-rm:focus, .bh-rm h2:focus { outline: none; }
.bh-rm::backdrop { background: var(--bh-overlay); }
.bh-rm a, .bh-rm a:hover, .bh-modal a, .bh-modal a:hover { text-decoration: none; }
.bh-rm-top { display: flex; flex-shrink: 0; align-items: flex-start; gap: 4px; padding: 8px 4px 8px 12px; border-bottom: 1px solid var(--bh-border); background: var(--bh-panel-bg); }
.bh-rm-head { flex: 1; min-width: 0; }
.bh-rm-tools { display: flex; flex-shrink: 0; align-items: center; gap: 4px; }
.bh-rm-pos { font-size: 12px; color: var(--bh-muted); white-space: nowrap; font-variant-numeric: tabular-nums; }
.bh-rm-icon { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 0; border: 0; border-radius: 6px; background: none; color: var(--bh-text); cursor: pointer; }
.bh-rm-icon:hover:not([disabled]) { background: var(--bh-bg-subtle); color: var(--bh-primary); }
.bh-rm-icon[disabled] { opacity: .35; cursor: default; }
.bh-rm-icon[hidden] { display: none; }
.bh-rm-icon:focus-visible { outline: 2px solid var(--bh-primary); outline-offset: 1px; }
.bh-rm-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.bh-rm-foot { display: flex; flex-shrink: 0; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 24px calc(16px + env(safe-area-inset-bottom)); border-top: 1px solid var(--bh-border); background: var(--bh-panel-bg); }
.bh-rm-foot:empty { display: none; }
@media (max-width: 720px) { .bh-rm-foot { padding: 12px 12px calc(12px + env(safe-area-inset-bottom)); } }
@media (max-height: 500px) { .bh-rm-foot { padding: 6px 12px calc(6px + env(safe-area-inset-bottom)); } }
@media (min-width: 1100px) and (min-height: 501px) {
  .bh-rm { width: min(1760px, calc(100vw - 48px)); height: calc(100vh - 48px); max-height: calc(100vh - 48px); margin: auto; border-radius: var(--bh-radius-lg); }
  .bh-rm-top { align-items: center; gap: 12px; padding: 8px 12px 8px 24px; }
}
@media (max-width: 720px) { .bh-rm-top { flex-direction: column-reverse; align-items: stretch; } .bh-rm-tools { justify-content: flex-end; } .bh-rm-head { padding-right: 8px; } }
@media (pointer: coarse), (max-width: 720px), (max-height: 500px) { .bh-rm-icon { width: 44px; height: 44px; } .bh-rm .bh-btn, .bh-rm .bhs__btn, .bh-rm .bh-input, .bh-rm summary { min-height: 44px; } .bh-rm .bh-input { font-size: 16px; } }`;
  const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICONS = { copy: svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>'), prev: svg('<path d="M15 18l-6-6 6-6"/>'), next: svg('<path d="M9 18l6-6-6-6"/>'), close: svg('<path d="M18 6L6 18M6 6l12 12"/>') };
  const icon = (name, label, more = '') => `<button type="button" class="bh-rm-icon" data-rm="${name}" aria-label="${label}" title="${label}" ${more}>${ICONS[name]}</button>`;
  const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), summary, iframe, [tabindex]:not([tabindex="-1"])';

  function open({ onClose, onCopy }) {
    if (!document.getElementById('bh-rm-css')) { const s = document.createElement('style'); s.id = 'bh-rm-css'; s.textContent = CSS; document.head.appendChild(s); }
    const d = document.createElement('dialog');
    d.className = 'bh-rm'; d.setAttribute('aria-labelledby', 'bh-rm-title'); d.tabIndex = -1;
    d.innerHTML = `<header class="bh-rm-top"><div class="bh-rm-head"><h2 id="bh-rm-title">Lädt …</h2></div><div class="bh-rm-tools"><span class="bh-rm-pos"></span>${icon('prev', 'Vorherige Abrechnung', 'hidden')}${icon('next', 'Nächste Abrechnung', 'hidden')}
      ${onCopy ? icon('copy', 'Link kopieren') : ''}${icon('close', 'Schließen')}</div></header><div class="bh-rm-body"></div><footer class="bh-rm-foot"></footer>`;
    let moves = {}; let gone = false; let pressed = null;
    d.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rm]');
      if (b) { if (b.dataset.rm === 'close') onClose(); else if (b.dataset.rm === 'copy') onCopy(); else moves[b.dataset.rm]?.(); }
      else if (e.target === d && pressed === d) onClose(); // a drag that ends outside is no click on the backdrop
    });
    d.addEventListener('pointerdown', (e) => { pressed = e.target; });
    d.addEventListener('cancel', (e) => { if (e.target !== d) return; e.preventDefault(); onClose(); });
    d.addEventListener('close', () => { if (!gone) onClose(); }); // the browser may close on a second Esc without asking
    d.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const all = [...d.querySelectorAll(FOCUSABLE)].filter((el) => el.checkVisibility());
      if (!all.length) return;
      const at = all.indexOf(document.activeElement);
      if (e.shiftKey ? at <= 0 : at === all.length - 1) { e.preventDefault(); all[e.shiftKey ? all.length - 1 : 0].focus(); }
    });
    document.body.appendChild(d);
    d.showModal();
    d.focus({ preventScroll: true });
    return {
      el: d, head: d.querySelector('.bh-rm-head'), body: d.querySelector('.bh-rm-body'), foot: d.querySelector('.bh-rm-foot'),
      nav({ position = '', prev = null, next = null } = {}) {
        moves = { prev, next };
        d.querySelector('.bh-rm-pos').textContent = position;
        for (const [name, fn] of Object.entries(moves)) { const b = d.querySelector(`[data-rm="${name}"]`); b.hidden = !position; b.disabled = !fn; }
      },
      destroy() { if (gone) return; gone = true; if (d.open) d.close(); d.remove(); },
    };
  }

  return { open };
})();
