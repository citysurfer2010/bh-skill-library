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
      el.innerHTML = `<section class="cs-box cs-about"><div class="cs-title-row"><h3>Worum geht es?</h3><button type="button" class="cs-linkbtn" data-edit>${c.description ? 'Bearbeiten' : 'Beschreiben'}</button></div>
        ${c.description ? `<p class="cs-about-text${open ? '' : ' is-short'}">${esc(c.description)}</p><button type="button" class="cs-linkbtn" data-more hidden>${open ? 'Weniger anzeigen' : 'Mehr anzeigen'}</button>` : '<p class="cs-muted">Noch keine Beschreibung.</p>'}</section>`;
      el.querySelector('[data-edit]').addEventListener('click', edit);
      const text = el.querySelector('.cs-about-text'); const more = el.querySelector('[data-more]');
      if (!text) return;
      more.hidden = !open && text.scrollHeight <= text.clientHeight + 1;
      more.addEventListener('click', () => { open = !open; text.classList.toggle('is-short', !open); more.textContent = open ? 'Weniger anzeigen' : 'Mehr anzeigen'; });
    }

    function close() { editing = false; last = null; read(current()); el.querySelector('[data-edit]').focus(); }

    function edit() {
      editing = true; last = null;
      el.innerHTML = `<section class="cs-box cs-about"><h3><label for="cs-about">Worum geht es?</label></h3><textarea id="cs-about" class="bh-input cs-area" rows="6"></textarea>
        <div class="cs-actions"><button type="button" class="bh-btn" data-drop>Abbrechen</button><button type="button" class="bh-btn cs-do" data-ready>Speichern</button></div></section>`;
      const area = el.querySelector('textarea'); let dropping = false; let pending = null;
      area.value = current().description || ''; area.focus();
      // true once the server has the text; a failed attempt is simply made again
      const store = () => {
        if (area.value === (current().description || '')) return Promise.resolve(true);
        pending = pending || save({ description: area.value }).finally(() => { pending = null; });
        return pending;
      };
      const drop = el.querySelector('[data-drop]');
      drop.addEventListener('pointerdown', () => { dropping = true; });
      drop.addEventListener('click', close);
      // leaving the text (another field, closing the case) keeps what was written
      area.addEventListener('focusout', (e) => { if (!dropping && !el.contains(e.relatedTarget)) store(); });
      el.querySelector('[data-ready]').addEventListener('click', async () => { if (await store() && await store()) close(); });
    }

    return { paint(c) { if (!editing) read(c); } };
  }

  return { bind };
})();
