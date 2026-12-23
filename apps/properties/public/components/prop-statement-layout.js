'use strict';
/** The frame of the statement dialog (css/statement.css): stepper, document beside one step, and the foot with one main button. */
window.PropLayout = (() => {
  const PANES = ['check', 'attachments', 'approve', 'send', 'message'];

  const FRAME = (inputs) => `<div class="pr-nk"><nav class="pr-nk-steps" aria-label="Fortschritt" data-steps></nav><div class="pr-nk-cols">
    <section class="pr-nk-doc" aria-label="Dokument"><div class="pr-nk-docbar"><button type="button" class="bh-btn pr-nk-close" data-doc-close>Zurück zu den Angaben</button><p class="pr-line-found" role="status" data-doc-note hidden></p><div class="pr-nk-tabs" role="tablist" aria-label="Belege" data-doc-tabs></div></div>
      <div class="pr-nk-stack" data-stack><div class="pr-nk-pane is-on" data-letter-pane><div class="pr-nk-dochead" data-doc-head></div><div class="pr-nk-docbody" data-doc></div></div></div></section>
    <section class="pr-nk-work" aria-label="Schritt"><button type="button" class="bh-btn pr-nk-showdoc" data-doc-open>Dokument ansehen</button>
      <h3 class="pr-nk-title" tabindex="-1" data-title></h3><p class="pr-nk-lead" data-lead></p><div class="pr-nk-panes">
      <div data-pane="check"><div data-problems></div><div data-result><p class="pr-muted">Rechnet …</p></div>${inputs}</div>
      <div data-pane="attachments" hidden></div><div data-pane="approve" hidden></div><div data-pane="send" hidden></div><div data-pane="message" hidden></div></div></section></div></div>`;

  const FOOT = '<div class="pr-nk-foot"><button type="button" class="bh-btn" data-back hidden>Zurück</button><div data-menu></div><div data-main></div></div>';

  /** One rare action stands there itself, only more than one hide behind a menu. items: [[action, label, danger]] */
  function menu(items) {
    const one = ([go, label, danger], cls) => `<button type="button" class="${cls}${danger ? ' is-danger' : ''}" data-go="${go}">${PropUI.esc(label)}</button>`;
    if (items.length < 2) return items.map((x) => one(x, 'bh-btn pr-nk-quiet')).join('');
    return `<details class="pr-nk-menu"><summary class="bh-btn">Weitere Aktionen</summary><div>${items.map((x) => one(x, 'pr-nk-item')).join('')}</div></details>`;
  }

  /** Redraws an element only when its content changes, so what has the focus or was mounted in it stays. */
  function fill(el, html) {
    if (el.prHtml === html) return;
    el.prHtml = html; el.innerHTML = html;
  }

  /** The divider between document and step can be dragged. */
  function divider(doc) {
    BHSidebarResize.attach(doc, { key: 'properties:statement-doc-width', min: 420, max: 1100 });
    doc.querySelector(':scope > .bh-sbr-handle')?.setAttribute('aria-label', 'Breite des Dokuments ändern');
  }

  const note = (text) => `<p class="pr-muted">${PropUI.esc(text)}</p>`;
  /** The one main button of a step: does something (data-go) or leads on (data-step). */
  const button = (attr, value, label, off = false) => `<button type="button" class="bh-btn bh-btn-primary" data-${attr}="${value}"${off ? ' disabled' : ''}>${PropUI.esc(label)}</button>`;

  return { PANES, FRAME, FOOT, menu, fill, divider, note, button };
})();
