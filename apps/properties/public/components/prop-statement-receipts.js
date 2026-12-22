'use strict';
/**
 * The left side: in „Berechnung prüfen“ the receipts beside the letter, each in its own viewer that stays loaded; else the letter.
 * create(doc element) → { set(receipts, urlOf), show(step), open(ref), find(ref, cents), destroy() }
 */
window.PropReceipts = (() => {
  const { esc, amount } = PropUI;
  const LETTER = 'letter';
  const NOT_FOUND = 'Betrag im Beleg nicht als Text gefunden, bitte selbst nachsehen.';

  function create(doc) {
    const tabs = doc.querySelector('[data-doc-tabs]'); const stack = doc.querySelector('[data-stack]'); const letter = doc.querySelector('[data-letter-pane]');
    let docs = []; let urlOf = null; let chosen = null; let checking = false; const open = new Map();

    function pane(ref) {
      if (ref === LETTER) return { el: letter };
      if (open.has(ref)) return open.get(ref);
      const d = docs.find((x) => x.document_ref === ref);
      const el = document.createElement('div');
      el.className = 'pr-nk-pane'; el.dataset.receiptPane = ref;
      stack.appendChild(el);
      const host = el.appendChild(Object.assign(document.createElement('div'), { className: 'pr-nk-pdf' }));
      const viewer = BHDocumentViewer.mount(host, { documents: [{ title: d.label, fileName: `${ref}.pdf`, url: urlOf(ref) }] });
      open.set(ref, { el, viewer });
      return open.get(ref);
    }

    function draw() {
      const current = checking ? chosen || LETTER : LETTER;
      tabs.hidden = !checking || !docs.length;
      tabs.innerHTML = [...docs, { document_ref: LETTER, label: 'Brief' }].map((d) => `<button type="button" role="tab" data-tab="${esc(d.document_ref)}" aria-selected="${d.document_ref === current}">${esc(d.label)}</button>`).join('');
      const on = pane(current).el;
      stack.querySelectorAll('.pr-nk-pane').forEach((p) => p.classList.toggle('is-on', p === on));
    }

    tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) { chosen = b.dataset.tab; draw(); } });

    return {
      /** The receipts with a file; the first one (Hausgeldabrechnung) is shown first. */
      set(receipts, url) {
        urlOf = url;
        const count = {};
        docs = receipts.filter((r) => r.document_ref).map((r) => { count[r.title] = (count[r.title] || 0) + 1; return { document_ref: r.document_ref, label: count[r.title] > 1 ? `${r.title} ${count[r.title]}` : r.title }; });
        if (!chosen || (chosen !== LETTER && !docs.some((d) => d.document_ref === chosen))) chosen = docs[0]?.document_ref || LETTER;
        draw();
      },
      show(step) { checking = step === 'check'; draw(); },
      open(ref) { if (!docs.some((d) => d.document_ref === ref)) return false; chosen = ref; draw(); return true; },
      /** Looks for the amount in the receipt; a hit says where to look, not that it is right. → { text, none } */
      async find(ref, cents) {
        if (!this.open(ref)) return { none: true, text: 'Dieser Beleg gehört nicht zu den Belegen der Abrechnung.' };
        const { viewer } = pane(ref);
        await viewer.ready;
        const german = amount(cents);
        for (const text of [german, german.replace(/\./g, '')]) {
          const hits = await viewer.find(text);
          if (hits === null) return { none: true, text: NOT_FOUND };
          if (hits) return { none: false, text: hits === 1 ? `1 Fundstelle für ${text} € markiert. Bitte mit dem Beleg vergleichen.` : `${hits} Fundstellen für ${text} € markiert, eine davon wird gezeigt. Weitere mit den Pfeilen über dem Beleg.` };
        }
        return { none: true, text: NOT_FOUND };
      },
      destroy() { for (const p of open.values()) { p.viewer.destroy(); p.el.remove(); } open.clear(); },
    };
  }

  return { create };
})();
