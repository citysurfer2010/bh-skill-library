'use strict';
/**
 * The layout of the statement dialog. From 1100 px: the PDF and the calculation side by side, each scrolling on its own, below
 * them the bar "Versand" that always stays in sight. Below that one column: next step, document, calculation, e-mail.
 */
window.PropLayout = (() => {
  const WIDE = '(min-width: 1100px) and (min-height: 501px)';
  const CSS = `
.pr-nk { display: flex; flex-direction: column; min-width: 0; }
.pr-nk-top, .pr-nk-ship { display: contents; }
.pr-nk [hidden], .pr-nk-head [hidden], .pr-nk-menu[hidden] { display: none !important; }
.pr-nk p, .pr-nk h3 { margin: 0; }
.pr-nk h3 { font-size: 12px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--bh-muted); }
.pr-nk-doc, .pr-nk-calc, .pr-nk-step, .pr-nk-way, .pr-nk-text { min-width: 0; padding: 12px; }
.pr-nk-step { order: 1; display: grid; gap: 8px; align-content: start; background: var(--bh-panel-bg); }
.pr-nk-doc { order: 2; border-bottom: 1px solid var(--bh-border); }
.pr-nk-calc { order: 3; }
.pr-nk-way { order: 4; border-top: 1px solid var(--bh-border); }
.pr-nk-text { order: 5; }
.pr-nk-way > div, .pr-nk-text > div, .pr-nk-scroll { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; align-content: start; }
.pr-nk-scroll { gap: 14px; }
.pr-nk-scroll > *:empty { display: none; }
.pr-nk-docscroll, .pr-nk-docbody, .pr-nk-pdfhost { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.pr-nk-pdfhost:empty { display: none; }
.pr-nk-dochead { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px 12px; }
.pr-nk-dochead:empty { display: none; }
.pr-nk-dochead .pr-hint { flex: 1 0 100%; }
.pr-nk-dochead .pr-muted { flex: 1 1 220px; min-width: 0; }
.pr-nk-pdf { box-sizing: border-box; width: 100%; height: 70vh; border: 1px solid var(--bh-border); border-radius: var(--bh-radius-sm); background: var(--bh-bg-subtle); }
.pr-nk-empty { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px 16px; border: 1px dashed var(--bh-border-mid); border-radius: var(--bh-radius); text-align: center; }
.pr-nk-empty strong { font-size: 16px; }
.pr-nk-empty .pr-muted { max-width: 36ch; }
.pr-nk-empty .bh-btn { display: none; }
.pr-nk-steps { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; margin: 0; padding: 0; list-style: none; font-size: 12px; color: var(--bh-muted); }
.pr-nk-steps li { padding-top: 4px; border-top: 4px solid var(--bh-border); }
.pr-nk-steps li.is-done { border-top-color: var(--bh-ok); color: var(--bh-ok); }
.pr-nk-steps li.is-now { border-top-color: var(--bh-primary); color: var(--bh-primary); font-weight: 700; }
.pr-nk-info { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; align-content: start; font-size: 13px; }
.pr-nk-info:empty { display: none; }
.pr-nk-info .pr-hint { padding: 6px 10px; }
.pr-nk-ways { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; font-weight: 600; }
.pr-nk-ways .is-ok { color: var(--bh-ok); }
.pr-nk-ways .is-bad { color: var(--bh-danger); }
.pr-nk-credit { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 10px; }
.pr-nk-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.pr-nk-actions [data-main] { flex: 1 1 200px; display: grid; min-width: 0; }
.pr-nk-actions [data-main]:empty { flex-basis: 0; }
.pr-nk-actions [data-main] .bh-btn { display: inline-flex; align-items: center; justify-content: center; box-sizing: border-box; min-height: 44px; text-align: center; }
.pr-nk-tools { display: flex; flex: 1; align-items: center; justify-content: space-between; gap: 8px; }
.pr-nk-menu { position: relative; margin-right: auto; }
.pr-hintfold { display: grid; gap: 8px; }
.pr-hintfold[open] { padding-bottom: 4px; }
.pr-hintfold > summary { min-height: 32px; display: flex; align-items: center; color: var(--bh-primary); font-weight: 600; cursor: pointer; }
.pr-hintfold > .pr-hint { margin-top: 8px; }
.pr-nk-menu > summary { list-style: none; cursor: pointer; display: inline-flex; align-items: center; }
.pr-nk-menu > div { position: absolute; bottom: calc(100% + 8px); left: 0; z-index: 6; display: grid; gap: 6px; width: max-content; max-width: calc(100vw - 32px); padding: 8px; border: 1px solid var(--bh-border); border-radius: var(--bh-radius); background: var(--bh-surface); box-shadow: var(--bh-shadow-md); }
.pr-nk-way ul { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: 13px; }
.pr-nk-way li { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 8px; overflow-wrap: anywhere; }
.pr-nk-way p, .pr-nk-text p { font-size: 13px; overflow-wrap: anywhere; }
.pr-nk-texthead { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pr-nk-texthead .bh-btn { display: none; }
.pr-nk-mail { padding: 8px 10px; border-radius: var(--bh-radius-sm); background: var(--bh-bg-subtle); font-size: 13px; overflow-wrap: anywhere; }
.pr-nk-mail p, .pr-nk-mail ul { margin: 0 0 8px; }
.pr-nk-mail ul { padding-left: 18px; }
.pr-nk-mail strong { font-weight: 700; }
.pr-nk-mail.is-plain { white-space: pre-wrap; }
.pr-letter { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; min-width: 0; }
.pr-letter ol, .pr-letter ul.pr-attach { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.pr-letter li[data-i] { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; }
.pr-letter .bh-input { width: 100%; box-sizing: border-box; min-width: 0; }
.pr-letter .pr-actions { gap: 8px; }
.pr-nk-head h2 { margin: 0; font-size: 16px; line-height: 1.3; overflow-wrap: anywhere; }
.pr-nk-head .pr-muted { min-width: 0; }
.pr-nk-line { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 12px; }
.pr-nk-result { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
.bh-modal.pr-send { width: min(640px, calc(100vw - 24px)); }
.pr-send .pr-nk-mail { max-height: 180px; overflow-y: auto; }
.pr-send .pr-ways { display: flex; flex-wrap: wrap; gap: 8px; }
.pr-send .pr-ways [aria-pressed="true"] { background: var(--bh-primary-soft); border-color: var(--bh-primary); color: var(--bh-primary); }
.pr-send dl { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 12px; margin: 0; }
.pr-send dd { margin: 0; overflow-wrap: anywhere; }
.pr-send p { margin: 0; }
@media (max-width: 720px) { .pr-nk-empty .pr-muted { max-width: none; } }
@media (max-height: 500px) {
  .pr-nk-head { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 14px; }
  .pr-nk-head .pr-muted { order: 1; flex: 1 1 260px; }
  .pr-nk-result { font-size: 16px; }
}
@media ${WIDE} {
  .pr-nk { height: 100%; }
  .pr-nk-top { display: flex; flex: 1; min-height: 0; }
  .pr-nk-ship { display: grid; flex-shrink: 0; grid-template-columns: minmax(380px, 1.1fr) minmax(240px, .9fr) minmax(320px, 1.6fr); grid-template-rows: minmax(0, 1fr); height: clamp(208px, 25vh, 240px); border-top: 1px solid var(--bh-border); background: var(--bh-panel-bg); }
  .pr-nk-ship:has(.is-full) { height: min(62vh, 620px); }
  .pr-nk-doc, .pr-nk-calc, .pr-nk-step, .pr-nk-way, .pr-nk-text { order: 0; border: 0; }
  .pr-nk-doc { --bh-sb-width: 55%; position: relative; display: flex; flex: 0 1 var(--bh-sb-width); min-width: 420px; padding: 0; border-right: 1px solid var(--bh-border); }
  .pr-nk-docscroll { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 12px 16px 12px 24px; }
  .pr-nk-docbody, .pr-nk-pdfhost { flex: 1; min-height: 0; }
  .pr-nk-pdf { flex: 1; height: auto; min-height: 240px; }
  .pr-nk-empty { flex: 1; }
  .pr-nk-empty .bh-btn { display: inline-flex; align-items: center; }
  .pr-nk-calc { flex: 1 1 0; min-width: 380px; overflow-y: auto; overscroll-behavior: contain; padding: 12px 24px 16px 20px; }
  .pr-nk-step { padding: 12px 16px 12px 24px; background: none; grid-template-rows: auto minmax(0, 1fr) auto; }
  .pr-nk-way, .pr-nk-text { overflow-y: auto; overscroll-behavior: contain; padding: 12px 16px; border-left: 1px solid var(--bh-border); }
  .pr-nk-text { padding-right: 24px; }
  .pr-nk-info { min-height: 0; overflow-y: auto; }
  .pr-nk-info:empty { display: grid; }
  .pr-nk-step .pr-nk-tools { flex: 0 0 auto; }
  .pr-nk-step .pr-nk-menu > div { left: auto; right: 0; }
  .pr-nk-texthead .bh-btn { display: inline-flex; align-items: center; min-height: 28px; height: 28px; font-size: 12px; }
  .pr-nk-mail { background: var(--bh-surface); }
  .pr-nk-head { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 16px; row-gap: 2px; }
}
@media ${WIDE} and (max-height: 700px) { .pr-nk-ship { height: 196px; } .pr-nk-step { gap: 6px; padding-top: 8px; padding-bottom: 8px; } .pr-nk-way, .pr-nk-text { padding-top: 8px; padding-bottom: 8px; } }
@media ${WIDE} and (pointer: coarse) { .pr-nk-ship { height: 240px; } .pr-nk-texthead .bh-btn { min-height: 44px; height: 44px; } }`;

  const FRAME = (inputs) => `<div class="pr-nk"><div class="pr-nk-top">
    <section class="pr-nk-doc" aria-label="Dokument"><div class="pr-nk-docscroll"><div class="pr-nk-dochead" data-doc-head></div><div class="pr-nk-docbody" data-doc></div></div></section>
    <section class="pr-nk-calc" aria-label="Berechnung"><div class="pr-nk-scroll"><div class="pr-hints" data-problems></div><div data-delivery-top></div><div data-result><p class="pr-muted">Rechnet …</p></div>${inputs}<div data-attach></div><div data-delivery-end></div></div></section></div>
    <div class="pr-nk-ship" role="region" aria-label="Versand">
    <section class="pr-nk-step pr-nk-card" aria-label="Nächster Schritt"><div data-progress></div><div class="pr-nk-info" data-card></div><div class="pr-nk-actions"><div data-main></div><div class="pr-nk-slot" data-tools-slot></div></div></section>
    <section class="pr-nk-way" aria-label="Weg und Empfänger"><div data-way></div></section>
    <section class="pr-nk-text" aria-label="E-Mail"><div data-text></div></section></div></div>`;

  function style() {
    if (document.getElementById('pr-nk-css')) return;
    const s = document.createElement('style'); s.id = 'pr-nk-css'; s.textContent = CSS; document.head.appendChild(s);
  }

  /** „Weitere“ and „Schließen“ stand in the bar on a wide screen, else at the foot of the dialog. */
  function tools() {
    const box = document.createElement('div');
    box.className = 'pr-nk-tools';
    box.innerHTML = '<details class="pr-nk-menu" hidden><summary class="bh-btn">Weitere</summary><div data-menu></div></details><button type="button" class="bh-btn" data-rm="close">Schließen</button>';
    return box;
  }

  /** „Weitere“ and „Schließen“ follow the width of the screen. */
  function place(shell, box) {
    const slot = shell.el.querySelector('[data-tools-slot]');
    if (slot && box) (window.matchMedia(WIDE).matches ? slot : shell.foot).appendChild(box);
  }

  /** Redraws an element only when its content changes, so what has the focus or was mounted in it stays. */
  function fill(el, html) {
    if (el.prHtml === html) return;
    el.prHtml = html; el.innerHTML = html;
  }

  /** The divider between document and calculation can be dragged. */
  function divider(doc) {
    BHSidebarResize.attach(doc, { key: 'properties:statement-doc-width', min: 420, max: 1100 });
    doc.querySelector(':scope > .bh-sbr-handle')?.setAttribute('aria-label', 'Breite des Dokuments ändern');
  }

  return { WIDE, FRAME, style, tools, place, fill, divider };
})();
