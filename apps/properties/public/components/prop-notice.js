'use strict';
/**
 * „Kündigung erfassen“ and „Kündigung zurücknehmen“ at a tenancy: /agreements/RA-…?modal=notice or ?modal=notice-withdraw.
 * The address decides what is open. app: { go(href, replace?), reload(), fail(e) }
 */
window.PropNotice = (() => {
  const { esc, date, href } = PropUI;
  const F = () => PropLedgerFields;
  const url = (number) => `/api/agreements/${encodeURIComponent(number)}/notice`;
  const send = (method, path, body) => PropApi.request(method, path, body).catch((e) => { throw Object.assign(e, { field: e.data?.field }); });
  let open = null;

  const cases = (state) => (state.cases.length ? `<ul class="pr-list">${state.cases.map((c) => `<li><a class="pr-row" href="${esc(c.url)}"><span class="pr-row-text"><span>${esc(c.label)}</span><span class="pr-muted">${esc(c.number)}</span></span></a></li>`).join('')}</ul>` : '');
  const link = (number, modal, label) => `<a class="bh-btn" data-notice-action href="${esc(href('agreement', number))}?modal=${modal}">${label}</a>`;

  /** Buttons in the head of the tenancy. */
  function actions(a, state) {
    if (a.draft || a.status_label === 'Beendet') return '';
    if (!a.terminated_on) return link(a.number, 'notice', 'Kündigung erfassen');
    return `${state?.recorded ? '' : link(a.number, 'notice', 'Kündigung erfassen')}${link(a.number, 'notice-withdraw', 'Kündigung zurücknehmen')}`;
  }

  /** The block on the tab „Details“ of a terminated tenancy. */
  function box(a, state) {
    if (!a.terminated_on) return '';
    const rest = state?.recorded && !state.complete ? `${PropUI.hint('Noch nicht alles angelegt.')}<div class="pr-actions">${link(a.number, 'notice', 'Fortsetzen')}</div>` : '';
    return `<section class="pr-box" data-block="notice"><header class="pr-box-head"><h3>${esc(a.end_on ? `Gekündigt zum ${date(a.end_on)}` : 'Gekündigt')}</h3></header>${state ? `${cases(state)}${rest}` : ''}</section>`;
  }

  function step(s) {
    const text = s.number && !s.text.includes(s.number) ? `${s.text} (${s.number})` : s.text;
    const inner = `<span class="pr-row-text"><span>${esc(s.label)}: ${esc(s.ok ? s.state || 'Gespeichert' : 'Nicht angelegt')}</span><span class="pr-muted">${esc(text)}</span></span>`;
    return `<li>${s.number ? `<a class="pr-row" href="${esc(`/cases/c/${s.number}`)}">${inner}</a>` : `<span class="pr-row">${inner}</span>`}</li>`;
  }
  const steps = (list) => `<ul class="pr-list">${list.map(step).join('')}</ul>`;
  const obsolete = (list) => (list || []).map((t) => PropUI.hint(t)).join('');

  /** What worked and what did not, in the same dialog; the missing steps can be tried again. */
  function outcome(number, out, app) {
    app.reload().catch(app.fail);
    const whole = out.complete;
    return { next: { title: whole ? 'Kündigung gespeichert' : 'Teilweise gespeichert', cancelLabel: 'Schließen', submitLabel: whole ? 'Fertig' : 'Fehlende Schritte wiederholen', busyLabel: 'Speichert …',
      // nothing is left to do: one button
      onOpen: whole ? (d) => d.querySelector('[data-cancel]').remove() : undefined,
      body: `${steps(out.steps)}${obsolete(out.obsolete)}${whole ? '' : PropUI.hint('Das Mietverhältnis ist gespeichert. Beim Wiederholen wird nur das Fehlende angelegt.')}`,
      onSubmit: whole ? () => {} : async () => outcome(number, await send('POST', url(number), {}), app) } };
  }

  const resume = (number, data, app, onOpen) => BHModal.open({ title: 'Kündigung fortsetzen', submitLabel: 'Fehlende Schritte anlegen', onOpen,
    body: `<p>Gekündigt zum ${esc(date(data.end_on))} ist gespeichert. Es fehlen noch Vorgänge oder die Bestätigung.</p>${cases(data)}`,
    onSubmit: async () => outcome(number, await send('POST', url(number), {}), app) });

  function form(number, data, app, onOpen) {
    const v = data.values; const values = { terminated_by: v.terminated_by, language: v.language, document_ref: v.document_ref };
    const touched = new Set(); let ticket = 0; let dialog = null; let pending = Promise.resolve();
    const hints = (d) => d.hints.map((h) => PropUI.hint(h.text, h.severity)).join('');
    const plan = (d) => `<p>Beim Speichern:</p><ul>${d.plan.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>`;
    const field = (name) => dialog.querySelector(`[name="${name}"]`);
    const typed = (name) => PropUI.parseDate(field(name).value) || '';
    /** Asks again with what the person chose; the rest follows the new suggestion. */
    async function refresh() {
      const mine = ++ticket;
      const q = {};
      for (const name of touched) q[name] = name in values ? values[name] : typed(name);
      try {
        const next = await send('GET', `${url(number)}?${PropApi.query(q)}${q.document_ref === '' ? '&document_ref=' : ''}`);
        if (mine !== ticket || !dialog.isConnected) return;
        for (const name of ['letter_on', 'received_on', 'end_on']) if (!touched.has(name)) field(name).value = date(next.values[name]);
        if (!touched.has('document_ref')) values.document_ref = next.values.document_ref;
        dialog.querySelector('[data-doc]').textContent = next.document_note;
        dialog.querySelector('[data-hints]').innerHTML = hints(next);
        dialog.querySelector('[data-plan]').innerHTML = plan(next);
      } catch (e) { if (mine === ticket) app.fail(e); }
    }
    const language = () => { dialog.querySelector('[data-field="language"]').hidden = values.terminated_by === 'landlord'; };
    const changed = (name) => { touched.add(name); language(); pending = refresh(); };
    return BHModal.open({ title: 'Kündigung erfassen', submitLabel: 'Kündigung speichern',
      body: `<p class="pr-muted">${esc(`${data.tenants} · ${data.unit}`)}<br>Speichern trägt das Ende ein und legt die Vorgänge an. Es wird nichts gesendet.</p>${F().select('terminated_by', 'Gekündigt von')}
        ${F().input('letter_on', 'Schreiben vom', { value: date(v.letter_on), hint: 'TT.MM.JJJJ' })}${F().input('received_on', 'Eingegangen am', { value: date(v.received_on), hint: 'TT.MM.JJJJ' })}
        ${F().input('end_on', 'Ende am', { value: date(v.end_on), hint: 'TT.MM.JJJJ' })}<div class="bh-field" data-field="document_ref"><span class="bh-label">Dokument aus dem DMS</span><div data-pick></div><span class="pr-muted" data-doc>${esc(data.document_note)}</span></div>
        ${F().select('language', 'Sprache der Bestätigung')}<div data-hints>${hints(data)}</div><div data-plan class="pr-muted">${plan(data)}</div>`,
      onOpen: (d) => {
        onOpen(d);
        dialog = d;
        F().selects(d, values, { terminated_by: { label: 'Gekündigt von', options: [{ value: 'tenant', label: 'Mieter' }, { value: 'landlord', label: 'Vermieter' }] },
          language: { label: 'Sprache der Bestätigung', options: [{ value: 'de', label: 'Deutsch' }, { value: 'en', label: 'Englisch' }] } }, changed);
        language();
        PropPicker.create(d.querySelector('[data-pick]'), { label: 'Dokument aus dem DMS', value: v.document_ref, text: data.document_label, swap: true, find: PropPicker.finder({ type: 'doc' }),
          manual: (q) => /^d\d{6}$/i.test(q), onChange: (ref) => { values.document_ref = ref; changed('document_ref'); } });
        for (const name of ['letter_on', 'received_on', 'end_on']) field(name).addEventListener('change', () => changed(name));
      },
      onSubmit: async () => {
        const shown = field('end_on').value;
        await pending;
        if (field('end_on').value !== shown) throw Object.assign(new Error(`Das Ende hat sich geändert, jetzt ${field('end_on').value}. Bitte prüfen und noch einmal speichern.`), { field: 'end_on' });
        const body = { version: data.version, terminated_by: values.terminated_by, language: values.language, document_ref: values.document_ref || '' };
        for (const [name, key] of [['letter_on', 'letter_on'], ['received_on', 'received_on'], ['end_on', 'end_on']]) {
          const day = F().day(dialog, name);
          if (!day && name !== 'letter_on') throw Object.assign(new Error('Datum fehlt'), { field: name });
          body[key] = day || '';
        }
        return outcome(number, await send('POST', url(number), body), app);
      } });
  }

  function withdraw(number, data, app, onOpen) {
    const end = data.restore_end ? `Die frühere Befristung bis ${date(data.restore_end)} wird wiederhergestellt.` : 'Das Ende wird geleert, das Mietverhältnis ist danach unbefristet.';
    return BHModal.open({ title: 'Kündigung zurücknehmen', submitLabel: 'Zurücknehmen', danger: true, onOpen,
      body: `<p>${esc(`Gekündigt zum ${date(data.end_on)}.`)}</p>${F().input('reason', 'Grund')}<p class="pr-muted">${esc(`Die Kündigung wird am Mietverhältnis entfernt. ${end}`)} Die Vorgänge bleiben und bekommen eine Notiz; die Bestätigung muss nicht mehr gesendet werden.</p>`,
      onSubmit: async (f) => {
        const reason = F().text(f, 'reason');
        if (!reason) throw Object.assign(new Error('Grund: fehlt'), { field: 'reason' });
        const out = await send('POST', `${url(number)}/withdraw`, { version: data.version, reason });
        app.reload().catch(app.fail);
        if (!out.problems.length && !out.obsolete.length) { Toast.show('Kündigung zurückgenommen', 'success'); return undefined; }
        const failed = out.problems.length ? `${PropUI.hint('Nicht alle Vorgänge ließen sich ergänzen, bitte dort von Hand notieren:')}<ul>${out.problems.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '';
        return { next: { title: 'Zurückgenommen', submitLabel: 'Fertig', onSubmit: () => {}, onOpen: (d) => d.querySelector('[data-cancel]').remove(), body: `${obsolete(out.obsolete)}${failed}` } };
      } });
  }

  function close() { const o = open; open = null; o?.dialog?.close(); }

  /** Opens, keeps or closes the dialog as the address says. */
  function sync(app) {
    const [, number] = /\/agreements\/(RA-\d+)$/i.exec(location.pathname) || [];
    const modal = new URLSearchParams(location.search).get('modal');
    const key = number && ['notice', 'notice-withdraw'].includes(modal) ? `${number.toUpperCase()}:${modal}` : '';
    if (open?.key === key) return;
    close();
    if (!key) return;
    const mine = { key, dialog: null };
    open = mine;
    const back = () => {
      if (open !== mine) return; // closed because the address moved on
      open = null;
      if (history.state?.depth) history.back(); else app.go(href('agreement', number.toUpperCase()), true);
    };
    const onOpen = (d) => { if (!mine.dialog) { mine.dialog = d; d.addEventListener('close', back); } };
    const ref = number.toUpperCase();
    send('GET', url(ref)).then((data) => {
      if (open !== mine) return;
      if (modal === 'notice-withdraw') { if (data.terminated_on) withdraw(ref, data, app, onOpen); else back(); return; }
      if (data.recorded && !data.complete) resume(ref, data, app, onOpen);
      else if (data.recorded || data.draft) back();
      else form(ref, data, app, onOpen);
    }).catch((e) => { app.fail(e); back(); });
  }

  return { sync, actions, box };
})();
