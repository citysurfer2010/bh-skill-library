'use strict';
/** One action as a line: what to do, how, until when, and the button that does it. Used in the case and on "Aktionen". */
window.CaseTasks = (() => {
  const esc = (s) => CaseUI.esc(s);
  const button = (act, label) => `<button type="button" class="bh-btn" data-act="${act}">${label}</button>`;
  const quiet = (act, label) => `<button type="button" class="cs-linkbtn cs-quiet" data-act="${act}">${label}</button>`;
  const BUTTONS = {
    mail: (t) => (t.own ? button('mail', 'Ansehen und senden') : '<span class="cs-muted">Liegt im Postfach einer anderen Person</span>'),
    link: (t) => `<a class="bh-btn" href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">Öffnen</a>${button('done', 'Erledigt')}`,
    todo: () => button('done', 'Erledigt'), next: () => button('next', 'Erledigt'), plan: () => button('plan', 'Festlegen'),
    assign: () => button('assign', 'Zuordnen') + button('reject', 'Nein'), payment: () => button('payment', 'Zur Zahlung'), date: () => button('date', 'Datum eintragen'),
  };

  const row = (t, i) => `<li class="cs-task" data-i="${i}"><div class="cs-task-text"><strong>${esc(t.title)}</strong>${t.detail ? `<span>${esc(t.detail)}</span>` : ''}
      ${t.case ? `<a class="cs-muted" href="/cases/c/${esc(t.case.number)}?from=actions">${esc(`${t.case.number} · ${t.case.title}`)}</a>` : ''}${CaseUI.dueBadge(t)}</div>
    <div class="cs-task-do">${BUTTONS[t.kind](t)}${t.kind === 'assign' ? '' : `<span class="cs-task-more">${t.kind === 'mail' ? quiet('done', 'Schon erledigt') : ''}${quiet('skip', 'Nicht machen')}</span>`}</div></li>`;

  const field = (name, label, extra) => `<div class="bh-field"><label class="bh-label" for="cs-a-${name}">${label}</label><input id="cs-a-${name}" name="${name}" class="bh-input" autocomplete="off" ${extra}></div>`;
  const day = (form) => { const v = form.elements.due.value.trim(); const d = v ? CaseUI.parseDate(v) : null; if (v && !d) throw new Error('Datum bitte als TT.MM.JJJJ'); return d; };
  const DATE = 'data-kind="date" placeholder="TT.MM.JJJJ" inputmode="numeric"';

  /** "Aktion hinzufügen" and "Nächsten Schritt festlegen". → the changed case or null */
  const add = (number, title = 'Aktion hinzufügen') => CaseActions.ask({ title, submitLabel: 'Speichern',
    body: `${field('what', 'Was ist zu tun?', 'required maxlength="200"')}${field('how', 'Wie? (optional)', 'maxlength="1000"')}${field('due', 'Bis wann? (optional)', DATE)}`,
    onSubmit: (form) => CasesApi.addTask(number, { title: form.elements.what.value, detail: form.elements.how.value, due_on: day(form) }) });

  const askDate = (number, t) => CaseActions.ask({ title: esc(t.title), submitLabel: 'Speichern', body: `<p>${esc(t.detail)}</p>${field('due', 'Datum', `required ${DATE}`)}`,
    onSubmit: async (form) => { const value = day(form); if (!value) throw new Error('Datum fehlt'); const c = await CasesApi.get(number); return CasesApi.update(number, { version: c.version, fields: { [t.field]: value } }); } });

  const askSkip = (number, t) => CaseActions.ask({ title: 'Aktion nicht machen', submitLabel: 'Nicht machen',
    body: `<p><strong>${esc(t.title)}</strong></p><div class="bh-field"><label class="bh-label" for="cs-a-why">Warum nicht?</label><textarea id="cs-a-why" name="why" class="bh-input cs-area" rows="3" required maxlength="500"></textarea></div>
      <p class="cs-muted">Der Grund steht danach im Vorgang. ${t.kind === 'mail' ? 'Der Entwurf bleibt in deinem Gmail liegen.' : t.kind === 'payment' ? 'Die Zahlung selbst bleibt offen.' : 'Du kannst die Aktion dort wieder öffnen.'}</p>`,
    onSubmit: (form) => CasesApi.skipTask(number, { ...(t.id ? { action: t.id } : { kind: t.kind, field: t.field }), reason: form.elements.why.value }) });

  /** Do it. → the changed case, or null when nothing changed. */
  async function act(number, t, what) {
    if (what === 'mail') return CaseTaskMail.open(number, t);
    if (what === 'skip') return askSkip(number, t);
    if (what === 'done') return CasesApi.changeTask(number, t.id, { done: true });
    if (what === 'open') return CasesApi.changeTask(number, t.id, { done: false });
    if (what === 'next') { const c = await CasesApi.get(number); return CasesApi.update(number, { version: c.version, next_step: '' }); }
    if (what === 'plan') return add(number, 'Nächsten Schritt festlegen');
    if (what === 'date') return askDate(number, t);
    await CasesApi.decideMail(number, t.message, what === 'assign');
    return CasesApi.get(number);
  }

  /** What happened; ticking off can be taken back right there. */
  function said(number, t, what, done) {
    const back = what === 'done' && { label: 'Rückgängig', onClick: async () => { try { await done(await act(number, t, 'open')); } catch (e) { Toast.show(e.message, 'error'); } } };
    Toast.show(what === 'done' ? 'Erledigt' : what === 'skip' ? 'Nicht gemacht, Grund gespeichert' : 'Gespeichert', 'success', back || null);
  }

  /** The buttons in el: items[i] belongs to data-i. onPay(number) shows the payment, done(case) follows every change. */
  function wire(el, items, { numberOf, onPay, done }) {
    el.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
      const t = items[b.closest('[data-i]').dataset.i]; const number = numberOf(t);
      if (b.dataset.act === 'payment') { onPay(number); return; }
      b.disabled = true;
      try { const next = await act(number, t, b.dataset.act); if (next) { if (b.dataset.act !== 'mail') said(number, t, b.dataset.act, done); await done(next); return; } } catch (e) { Toast.show(e.message, 'error'); }
      b.disabled = false;
    }));
  }

  /** The block at the top of a case. */
  function block(c) {
    const { open, done } = c.tasks;
    const closed = c.phase === 'done' || c.phase === 'cancelled';
    const old = done.length ? `<details class="cs-more"><summary>${[[done.filter((t) => !t.reason).length, 'Erledigt'], [done.filter((t) => t.reason).length, 'Nicht gemacht']].filter(([n]) => n).map(([n, l]) => `${l} (${n})`).join(', ')}</summary><ul class="cs-list">${done.map((t, i) => `<li class="cs-task is-done" data-i="${open.length + i}"><div class="cs-task-text"><span>${esc(t.title)}</span><span class="cs-muted">${esc(t.reason ? `Nicht gemacht am ${CaseUI.date(t.done_at)}: ${t.reason}` : `${t.sent ? 'Gesendet' : t.kind === 'mail' ? 'Ohne Senden abgehakt' : 'Erledigt'} am ${CaseUI.date(t.done_at)}`)}</span></div>${closed || t.sent ? '' : `<div class="cs-task-do">${button('open', 'Wieder öffnen')}</div>`}</li>`).join('')}</ul></details>` : '';
    if (closed && !old) return '';
    return `<section class="cs-box cs-todo"><div class="cs-title-row">${CaseInfo.head('Was ist zu tun?', 'tasks')}${closed ? '' : CaseExtra.action('data-add-task', 'Aktion hinzufügen', 'plus', 'cs-do', 'Hinzufügen')}</div>
      ${open.length ? `<ul class="cs-list">${open.map(row).join('')}</ul>` : `<p class="cs-muted">${closed ? 'Der Vorgang ist abgeschlossen.' : 'Gerade nichts. Du wartest auf andere.'}</p>`}${old}</section>`;
  }

  function paint(c, tools, { payment }) {
    tools.block('tasks', block(c), (el) => {
      const done = (next) => tools.run(() => next, '');
      // the first thing to do is the main button of the case; a payment has its own below
      if (c.type !== 'payment') el.querySelector('.cs-task:first-child:not(.is-done) .bh-btn:not([data-act="done"], [data-act="next"], [data-act="payment"])')?.classList.add('bh-btn-primary');
      wire(el, [...c.tasks.open, ...c.tasks.done], { numberOf: () => c.number, onPay: () => payment.open(), done });
      el.querySelector('[data-add-task]')?.addEventListener('click', async () => { const next = await add(c.number); if (next) done(next); });
    });
  }

  const GROUPS = [['Überfällig', (t) => t.due_class === 'overdue'], ['Heute und in den nächsten 7 Tagen', (t) => t.due_class === 'soon'], ['Später', (t) => t.due_on], ['Ohne Frist', () => true]];
  /** The page "Aktionen". */
  function page(el, items, { go, done }) {
    let rest = items.map((t, i) => [t, i]);
    const groups = GROUPS.map(([label, fits]) => { const hit = rest.filter(([t]) => fits(t)); rest = rest.filter(([t]) => !fits(t)); return [label, hit]; }).filter(([, hit]) => hit.length);
    el.innerHTML = `<div class="cs-mine cs-actions-page">${groups.map(([label, hit]) => `<section><h2>${esc(label)} <span>${hit.length}</span></h2><div class="cs-box"><ul class="cs-list">${hit.map(([t, i]) => row(t, i)).join('')}</ul></div></section>`).join('') || '<p class="cs-empty">Für dich ist nichts zu tun.</p>'}</div>`;
    wire(el, items, { numberOf: (t) => t.case.number, onPay: (n) => go(`/cases/c/${n}?from=actions&show=payment`), done });
  }

  return { paint, page };
})();
