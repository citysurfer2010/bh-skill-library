'use strict';
/** "Worum geht es?": the description at the top of a case. Read first; "Bearbeiten" opens the text with "Speichern" and "Abbrechen". */
window.CaseAbout = (() => {
  const esc = (s) => CaseUI.esc(s);

  /** → { paint(case) } */
  function bind(el, { save, current }) {
    let editing = false; let open = false; let last = null;

    function read(c) {
      if (last === c.description) return;
      last = c.description;
      el.innerHTML = `<section class="cs-box cs-about"><div class="cs-title-row">${CaseInfo.head('Worum geht es?', 'about')}<button type="button" class="bh-btn" data-edit>${CaseExtra.PENCIL}<span>${c.description ? 'Bearbeiten' : 'Beschreiben'}</span></button></div>
        ${c.description ? `<p class="cs-about-text">${esc(c.description)}</p><button type="button" class="cs-linkbtn" data-more hidden></button>` : '<p class="cs-muted">Noch keine Beschreibung.</p>'}</section>`;
      el.querySelector('[data-edit]').addEventListener('click', edit);
      const text = el.querySelector('.cs-about-text'); const more = el.querySelector('[data-more]');
      if (!text) return;
      CaseFold.watch(text, more, () => open);
      more.addEventListener('click', () => { open = !open; CaseFold.fit(text, more, () => open); });
    }

    function close() { editing = false; last = null; delete el.dataset.unsaved; read(current()); el.querySelector('[data-edit]').focus(); }

    function edit() {
      editing = true;
      el.innerHTML = `<section class="cs-box cs-about"><h3><label for="cs-about">Worum geht es?</label></h3><textarea id="cs-about" class="bh-input cs-area" rows="6"></textarea>
        <div class="cs-actions"><button type="button" class="bh-btn" data-drop>Abbrechen</button><button type="button" class="bh-btn bh-btn-primary" data-ready>Speichern</button></div></section>`;
      const area = el.querySelector('textarea');
      area.value = current().description || ''; area.focus();
      area.addEventListener('input', () => { el.dataset.unsaved = '1'; });
      el.querySelector('[data-drop]').addEventListener('click', close);
      // not saved: the text stays open, and the next click tries again
      el.querySelector('[data-ready]').addEventListener('click', async () => { if (area.value === (current().description || '') || await save({ description: area.value })) close(); });
    }

    return { paint(c) { if (!editing) read(c); } };
  }

  return { bind };
})();
