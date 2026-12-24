'use strict';
/** Writing (makes a shipment in BH Versand and goes there) and the mails of the case: with its number in the subject, put there automatically, or suggested. */
window.CaseMail = (() => {
  const esc = (s) => CaseUI.esc(s);
  const input = (name, label, value, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-m-${name}">${label}</label><input id="cs-m-${name}" name="${name}" class="bh-input" value="${esc(value || '')}" autocomplete="off" ${extra}></div>`;

  async function write(c, done) {
    let subject;
    try { subject = (await CasesApi.subject(c.number)).subject; } catch (e) { Toast.show(e.message, 'error'); return; }
    const known = c.fields.tenant?.ref ? c.fields.tenant : c.fields.company?.ref ? c.fields.company : null;
    let to;
    BHModal.open({ title: 'Brief oder E-Mail schreiben', submitLabel: 'Weiter in BH Versand', busyLabel: 'Legt an …',
      body: `<p class="cs-muted">Hier legst du nur Empfänger und Betreff fest. Text schreiben, ansehen und verschicken kannst du danach in BH Versand.</p><div class="bh-field"><label class="bh-label" for="cs-to">Empfänger</label><div data-to></div></div>${input('email', 'E-Mail (optional)', '', 'type="email"')}
        ${input('subject', 'Betreff', subject, 'required maxlength="200"')}`,
      onOpen: (d) => { to = CaseFind.mount(d.querySelector('[data-to]'), { id: 'cs-to', kind: 'contact', free: true, placeholder: 'Name eingeben', value: known }); },
      onSubmit: async (form) => {
        const f = form.elements;
        const who = await to.get();
        if (!who) throw new Error('Bitte einen Empfänger angeben.');
        const made = await CasesApi.letter(c.number, { subject: f.subject.value, recipient: { ...(who.ref ? { contact: who.ref } : { name: who.name }), email: f.email.value } });
        done(made);
      } });
  }

  /** The name is enough; the address shows on the name. */
  const sender = (from) => { const name = String(from || '').replace(/\s*<.*>/, '').replace(/"/g, '').trim(); return name || from || ''; };

  /** One mail: subject, sender, what it says and what to do; a suggestion asks whether it belongs here. */
  function row(m) {
    const open = m.state === 'suggested';
    const todo = m.todo ? `<span><strong>Zu tun:</strong> ${esc(m.todo)}${m.due_on ? ` (bis ${esc(CaseUI.date(m.due_on))})` : ''}</span>` : '';
    const ask = open ? `<span class="cs-mail-ask"><span>Gehört diese E-Mail zu diesem Vorgang?</span><button type="button" class="bh-btn" data-mail="${esc(m.id)}" data-accept="1">Zuordnen</button><button type="button" class="bh-btn" data-mail="${esc(m.id)}">Nein</button></span>` : '';
    return `<li class="cs-row cs-mail-row"><span class="cs-row-text"><a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.subject || 'Ohne Betreff')}</a><span class="cs-muted" title="${esc(m.from || '')}">${esc([sender(m.from), CaseUI.date(m.date), open ? 'Vorschlag' : m.sure === false && 'möglicherweise zu diesem Vorgang'].filter(Boolean).join(' · '))}</span>
      ${m.summary ? `<span>${esc(m.summary)}</span>` : ''}${todo}${ask}</span></li>`;
  }

  function list(data) {
    const body = data.items.length ? `<ul class="cs-list">${data.items.map(row).join('')}</ul>` : '<p class="cs-muted">Noch keine E-Mails zu diesem Vorgang.</p>';
    return `${body}<label class="cs-check"><input type="checkbox" data-intake ${data.intake ? 'checked' : ''}> Neue E-Mails und Dokumente automatisch zuordnen, fehlende Vorgänge vorschlagen</label>`;
  }

  /** → { paint(case) } */
  function bind(el, tools) {
    let seen = '';
    const frame = (body) => `<section class="cs-box cs-stack"><div class="cs-title-row">${CaseInfo.head('Briefe und E-Mails', 'mails')}${CaseExtra.action('data-write', 'Brief oder E-Mail schreiben', 'send', 'cs-do', 'Schreiben')}</div>${body}</section>`;
    async function load() {
      const number = tools.current().number;
      el.innerHTML = frame('<p class="cs-muted">Lädt …</p>');
      let body;
      try { body = list(await CasesApi.mails(number)); } catch (e) { body = `<p class="cs-muted">${esc(e.message)}</p>`; }
      if (tools.alive()) el.innerHTML = frame(body);
    }
    el.addEventListener('click', async (e) => {
      if (e.target.closest('[data-write]')) { write(tools.current(), (made) => { location.href = made.url; }); return; }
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
    };
  }

  return { bind };
})();
