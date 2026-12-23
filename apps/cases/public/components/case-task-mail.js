'use strict';
/** The mail of an action: read it, change it, send it with one click. Its address is /cases/c/V000001?task=<id>. */
window.CaseTaskMail = (() => {
  const esc = (s) => CaseUI.esc(s);
  const input = (name, label, value, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-t-${name}">${label}</label><input id="cs-t-${name}" name="${name}" class="bh-input" value="${esc(value)}" autocomplete="off" ${extra}></div>`;

  /** → the changed case, or null when the person leaves without sending. */
  async function open(number, task) {
    let m;
    try { m = await CasesApi.taskMail(number, task.id); } catch (e) { Toast.show(e.message, 'error'); return null; }
    const back = location.href; const here = new URL(`${window.APP_BASE}/c/${number}`, location.origin);
    here.searchParams.set('from', new URLSearchParams(location.search).get('from') || 'actions'); here.searchParams.set('task', task.id);
    history.replaceState(null, '', here);
    return new Promise((resolve) => {
      let result = null;
      BHModal.open({ title: 'E-Mail prüfen und senden', submitLabel: 'Jetzt senden', busyLabel: 'Sendet …',
        body: `${input('to', 'An', m.to, 'required')}${m.cc ? input('cc', 'Kopie', m.cc) : ''}${input('subject', 'Betreff', m.subject, 'required maxlength="300"')}
          <div class="bh-field"><label class="bh-label" for="cs-t-text">Text</label><textarea id="cs-t-text" name="text" class="bh-input cs-area cs-mail-text" required>${esc(m.text)}</textarea></div>
          ${m.attachments.length ? `<p class="cs-muted">Anlagen: ${esc(m.attachments.join(', '))}</p>` : ''}
          <p class="cs-muted">**So** wird fett, „- “ am Zeilenanfang wird ein Listenpunkt.</p>
          ${m.below ? `<details class="cs-more"><summary>Signatur und bisheriger Verlauf</summary><p class="cs-mail-below">${esc(m.below)}</p></details>` : ''}`,
        onOpen: (d) => { d.classList.add('cs-wide'); const url = new URL(back); url.searchParams.delete('task'); d.addEventListener('close', () => { history.replaceState(null, '', url); resolve(result); }, { once: true }); },
        onSubmit: async (form) => {
          const f = form.elements;
          result = await CasesApi.sendTask(number, task.id, { rev: m.rev, to: f.to.value, ...(f.cc ? { cc: f.cc.value } : {}), subject: f.subject.value, text: f.text.value });
          Toast.show('E-Mail gesendet', 'success');
        } });
    });
  }

  return { open };
})();
