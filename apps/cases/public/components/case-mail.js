'use strict';
/** "Schreiben" (a shipment in BH Versand) and the mails that carry the case number in their subject. */
window.CaseMail = (() => {
  const esc = (s) => CaseUI.esc(s);
  const input = (name, label, value, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-m-${name}">${label}</label><input id="cs-m-${name}" name="${name}" class="bh-input" value="${esc(value || '')}" autocomplete="off" ${extra}></div>`;

  async function write(c, done) {
    let subject;
    try { subject = (await CasesApi.subject(c.number)).subject; } catch (e) { Toast.show(e.message, 'error'); return; }
    const known = c.fields.tenant?.ref ? c.fields.tenant : c.fields.company?.ref ? c.fields.company : null;
    let who = known;
    BHModal.open({ title: 'Schreiben', submitLabel: 'In BH Versand anlegen', busyLabel: 'Legt an …',
      body: `<div class="bh-field"><span class="bh-label">Empfänger (Kontakt)</span><div data-to></div></div>${input('name', 'Oder Name', '', 'maxlength="160"')}${input('email', 'E-Mail (optional)', '', 'type="email"')}
        ${input('subject', 'Betreff', subject, 'required maxlength="200"')}<p class="cs-muted">Gesendet wird nur in BH Versand.</p>`,
      onOpen: (d) => CasePicker.mount(d.querySelector('[data-to]'), { kind: 'contact', label: 'Empfänger', value: known?.ref, currentLabel: known?.label, none: 'Kein Kontakt', onPick: (x) => { who = x; } }),
      onSubmit: async (form) => {
        const f = form.elements;
        const made = await CasesApi.letter(c.number, { subject: f.subject.value, recipient: { ...(who && !f.name.value.trim() ? { contact: who.ref } : {}), name: f.name.value, email: f.email.value } });
        done(made);
      } });
  }

  function list(data) {
    const rows = data.items.map((m) => `<li class="cs-row"><span class="cs-row-text"><a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.subject)}</a><span class="cs-muted">${esc([m.from, CaseUI.date(m.date), m.sure === false && 'möglicherweise zu diesem Vorgang'].filter(Boolean).join(' · '))}</span></span></li>`).join('');
    return rows ? `<ul class="cs-list">${rows}</ul>` : '<p class="cs-muted">Keine E-Mails mit dieser Vorgangsnummer im Betreff.</p>';
  }

  /** → { paint(case), write() } */
  function bind(el, tools) {
    let seen = ''; let made = null;
    const frame = (body) => `<section class="cs-box cs-stack"><h3>E-Mails</h3>${made ? `<div class="cs-notice"><span>Sendung ${esc(made.number)} angelegt.</span><a class="bh-btn bh-btn-primary" href="${esc(made.url)}">In BH Versand öffnen</a></div>` : ''}${body}</section>`;
    async function load() {
      const number = tools.current().number;
      el.innerHTML = frame('<p class="cs-muted">Lädt …</p>');
      let body;
      try { body = list(await CasesApi.mails(number)); } catch (e) { body = `<p class="cs-muted">${esc(e.message)}</p>`; }
      if (tools.alive()) el.innerHTML = frame(body);
    }
    return {
      paint(c) { if (seen !== c.number) { seen = c.number; load(); } },
      write: () => write(tools.current(), (next) => { made = next; load(); tools.run(() => tools.reload()); }),
    };
  }

  return { bind };
})();
