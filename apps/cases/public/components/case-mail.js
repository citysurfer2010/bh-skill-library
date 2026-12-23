'use strict';
/** "Schreiben" (a shipment in BH Versand) and the mails of the case: with its number in the subject, put there automatically, or suggested. */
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

  /** One mail: subject, sender, what it says and what to do; a suggestion asks whether it belongs here. */
  function row(m) {
    const open = m.state === 'suggested';
    const todo = m.todo ? `<span><strong>Zu tun:</strong> ${esc(m.todo)}${m.due_on ? ` (bis ${esc(CaseUI.date(m.due_on))})` : ''}</span>` : '';
    const ask = open ? `<span class="cs-mail-ask"><span>Gehört diese E-Mail zu diesem Vorgang?</span><button type="button" class="bh-btn" data-mail="${esc(m.id)}" data-accept="1">Zuordnen</button><button type="button" class="bh-btn" data-mail="${esc(m.id)}">Nein</button></span>` : '';
    return `<li class="cs-row"><span class="cs-row-text"><a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.subject || 'Ohne Betreff')}</a><span class="cs-muted">${esc([m.from, CaseUI.date(m.date), open ? 'Vorschlag' : m.sure === false && 'möglicherweise zu diesem Vorgang'].filter(Boolean).join(' · '))}</span>
      ${m.summary ? `<span>${esc(m.summary)}</span>` : ''}${todo}${ask}</span></li>`;
  }

  function list(data) {
    const body = data.items.length ? `<ul class="cs-list">${data.items.map(row).join('')}</ul>` : '<p class="cs-muted">Noch keine E-Mails zu diesem Vorgang.</p>';
    return `${body}<label class="cs-check"><input type="checkbox" data-intake ${data.intake ? 'checked' : ''}> Neue E-Mails aus meinem Postfach automatisch zuordnen</label>`;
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
    el.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-mail]'); if (!b) return;
      b.disabled = true;
      try { await CasesApi.decideMail(tools.current().number, b.dataset.mail, !!b.dataset.accept); if (b.dataset.accept) tools.run(() => tools.reload()); } catch (x) { Toast.show(x.message, 'error'); }
      load();
    });
    el.addEventListener('change', async (e) => {
      if (!e.target.matches('[data-intake]')) return;
      try { await CasesApi.mailIntake(e.target.checked); Toast.show('Gespeichert', 'success'); } catch (x) { e.target.checked = !e.target.checked; Toast.show(x.message, 'error'); }
    });
    return {
      paint(c) { if (seen !== c.number) { seen = c.number; load(); } },
      write: () => write(tools.current(), (next) => { made = next; load(); tools.run(() => tools.reload()); }),
    };
  }

  return { bind };
})();
