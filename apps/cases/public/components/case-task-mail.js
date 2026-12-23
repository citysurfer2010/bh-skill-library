'use strict';
/** The mail of an action: seen as it will arrive, changed in place, sent with one click. Its address is /cases/c/V000001?task=<id>. */
window.CaseTaskMail = (() => {
  const esc = (s) => CaseUI.esc(s);
  const input = (name, label, value, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-t-${name}">${label}</label><input id="cs-t-${name}" name="${name}" class="bh-input" value="${esc(value)}" autocomplete="off" ${extra}></div>`;

  /** Leaving with changes asks once: go on or discard. → what Esc does: ask, or back to the text; true = stay open. */
  function guard(d) {
    let changed = false; const cancel = d.querySelector('[data-cancel]'); const note = d.querySelector('.bh-modal-error'); const send = d.querySelector('[type=submit]');
    const stay = Object.assign(document.createElement('button'), { type: 'button', className: 'bh-btn', textContent: 'Weiter bearbeiten', hidden: true });
    cancel.after(stay);
    const asking = () => !stay.hidden;
    function ask(on) {
      stay.hidden = !on; send.hidden = on; note.hidden = !on;
      note.textContent = on ? 'Du hast die E-Mail geändert. Beim Verwerfen gehen die Änderungen verloren.' : '';
      cancel.textContent = on ? 'Verwerfen' : 'Abbrechen'; cancel.classList.toggle('bh-btn-danger', on);
      if (on) stay.focus(); else d.querySelector('.cs-editor-text').focus();
    }
    d.addEventListener('input', () => { changed = true; if (asking()) ask(false); });
    d.addEventListener('click', (e) => { if (e.target === cancel && changed && !asking()) { e.preventDefault(); e.stopPropagation(); ask(true); } }, true);
    stay.addEventListener('click', () => ask(false));
    // Enter in a line must never send the mail
    d.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault(); });
    return () => { if (changed) ask(!asking()); return changed; };
  }

  /** → the changed case, or null when the person leaves without sending. */
  async function open(number, task) {
    let m;
    try { m = await CasesApi.taskMail(number, task.id); } catch (e) { Toast.show(e.message, 'error'); return null; }
    const back = location.href; const here = new URL(`${window.APP_BASE}/c/${number}`, location.origin);
    here.searchParams.set('from', new URLSearchParams(location.search).get('from') || 'actions'); here.searchParams.set('task', task.id);
    history.replaceState(null, '', here); CaseModal.at();
    return new Promise((resolve) => {
      let result = null; let editor; let escape;
      BHModal.open({ title: 'E-Mail prüfen und senden', submitLabel: 'Jetzt senden', busyLabel: 'Sendet …', onEscape: () => escape(),
        body: `<div class="cs-mail-form" tabindex="-1" autofocus>${input('to', 'An', m.to, 'required inputmode="email"')}${m.cc ? input('cc', 'Kopie', m.cc, 'inputmode="email"') : ''}${input('subject', 'Betreff', m.subject, 'required maxlength="300"')}
          <div class="bh-field"><span class="bh-label">Text</span><div data-editor></div></div>
          ${m.attachments.length ? `<p class="cs-muted">Anlagen: ${esc(m.attachments.join(', '))}</p>` : ''}
          ${m.below ? `<details class="cs-more"><summary>Signatur und bisheriger Verlauf</summary><div class="cs-mail-html cs-mail-below">${m.below}</div></details>` : ''}</div>`,
        onOpen: (d) => {
          d.classList.add('cs-wide'); editor = CaseMailEditor.mount(d.querySelector('[data-editor]'), { html: m.html, label: 'Text der E-Mail' }); escape = guard(d);
          requestAnimationFrame(() => { d.scrollTop = 0; }); // the focus on the long form must not hide the title
          const url = new URL(back); url.searchParams.delete('task');
          d.addEventListener('close', () => { history.replaceState(null, '', url); CaseModal.at(); resolve(result); }, { once: true });
        },
        onSubmit: async (form) => {
          const f = form.elements;
          if (editor.empty()) throw new Error('Der Text ist leer.');
          result = await CasesApi.sendTask(number, task.id, { rev: m.rev, to: f.to.value, ...(f.cc ? { cc: f.cc.value } : {}), subject: f.subject.value, html: editor.value() });
          Toast.show('E-Mail gesendet', 'success');
        } });
    });
  }

  return { open };
})();
