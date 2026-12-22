'use strict';
/** One shipment on its own page: the PDF on the left in full height, on the right everything to check. On the phone two tabs. */
window.DispatchRecord = (() => {
  const { esc, day, badge, names, toggle } = DispatchUI;
  const P = DispatchParts;

  const head = (s, ctx) => `<header class="vs-rec-head"><a class="bh-btn" href="${ctx.back}">Zurück</a>
    <div class="vs-rec-title"><h1>${esc(names(s))}</h1><div class="vs-muted">${esc([s.number, s.title, s.context, s.due_on && `Frist ${day(s.due_on)}`].filter(Boolean).join(' · '))}</div></div>${badge(s.status)}
    <nav class="vs-rec-nav" aria-label="Blättern"><span class="vs-muted">${ctx.position}</span><a class="bh-btn${ctx.prev ? '' : ' is-off'}" ${ctx.prev ? `href="${ctx.prev}"` : 'aria-disabled="true"'}>Vorherige</a><a class="bh-btn${ctx.next ? '' : ' is-off'}" ${ctx.next ? `href="${ctx.next}"` : 'aria-disabled="true"'}>Nächste</a></nav></header>`;

  /** The one place that puts a PDF into the page. → { destroy() } */
  function mountPdf(host, { title, url }) {
    const frame = Object.assign(document.createElement('iframe'), { className: 'vs-pdf', title, src: `${url}#view=FitH` });
    host.appendChild(frame);
    return { destroy: () => frame.remove() };
  }
  let pdf = null;

  /** The files of a shipment in their section, one of them shown. */
  function viewer(section, s, shown) {
    pdf?.destroy(); pdf = null;
    const a = s.attachments.find((x) => x.id === shown) || s.attachments[0];
    if (!a) { section.innerHTML = '<p class="vs-empty">Kein PDF an dieser Sendung.</p>'; return; }
    const url = DispatchApi.fileUrl(s.number, a.id);
    section.innerHTML = `<div class="vs-pdf-bar">${s.attachments.map((x) => `<button type="button" class="vs-way${x.id === a.id ? ' is-on' : ''}" data-file="${x.id}">${esc(x.name)}</button>`).join('')}<a class="bh-btn bh-btn-sm" href="${url}" target="_blank" rel="noopener">PDF öffnen</a></div>`;
    pdf = mountPdf(section, { title: a.name, url });
  }

  // What is typed but not saved: field name → text. Drawing again keeps it, and while it is there nothing is checked or sent.
  const inputs = (host) => [...host.querySelectorAll('.vs-rec-side input:not([type="checkbox"]):not([readonly]), .vs-rec-side textarea:not([readonly])')];
  const open = (host) => inputs(host).filter((el) => el.name && el.value !== el.defaultValue);
  const dirty = (host) => open(host).length > 0;

  function lock(host) {
    const has = dirty(host);
    host.querySelectorAll('[data-send-one], [data-delivery="release"]').forEach((el) => { if (el.dataset.off === undefined) el.dataset.off = el.disabled ? '1' : ''; el.disabled = has || el.dataset.off === '1'; });
    const hint = host.querySelector('[data-unsaved]');
    if (hint) { hint.hidden = !has; const why = failed?.number === host.querySelector('.vs-rec').dataset.number ? failed.text : ''; hint.textContent = why ? `Nicht gespeichert: ${why}. Die Eingaben sind noch da.` : 'Erst speichern'; hint.classList.toggle('vs-bad', !!why); }
  }
  let failed = null; // { number, text } of the last save that did not work

  /** One save for every open field: the text and the recipients. */
  async function saveAll(host, s, save) {
    const changed = open(host); if (!changed.length) return;
    const patch = {};
    if (changed.some((el) => el.name === 'subject' || el.name === 'body')) Object.assign(patch, { subject: value(host, 'subject'), body: value(host, 'body') });
    if (changed.some((el) => /-\d+$/.test(el.name))) patch.recipients = s.recipients.map((r, i) => ({ ...r, name: value(host, `name-${i}`), email: value(host, `email-${i}`), street: value(host, `street-${i}`), zip: value(host, `zip-${i}`), city: value(host, `city-${i}`) }));
    // a field counts as saved only once the server has taken it: a failed save keeps the text and the lock
    const sent = changed.map((el) => [el, el.value]);
    failed = null; dropped = null;
    await save(patch, () => sent.forEach(([el, text]) => { el.defaultValue = text; }), (e) => { failed = { number: s.number, text: e.message.replace(/\.$/, '') }; });
  }

  // Typed recipient fields belong to a position: once the recipients changed on the server, they could land on another person.
  const PERSON_FIELD = /^(name|email|street|zip|city)-(\d+)$/;
  const LABELS = { name: 'Name', email: 'E-Mail', street: 'Straße', zip: 'PLZ', city: 'Ort' };
  const people = (host) => JSON.stringify(inputs(host).concat([...host.querySelectorAll('.vs-person input[readonly]')]).filter((el) => PERSON_FIELD.test(el.name)).map((el) => [el.name, el.defaultValue]).sort());
  let dropped = null; // { number, lines } typed recipient values that were not taken over

  function restore(host, s, typed, before) {
    const changed = before !== people(host);
    for (const [name, text] of typed) {
      const el = host.querySelector(`[name="${name}"]`);
      const person = PERSON_FIELD.exec(name);
      if (person && (changed || !el || el.readOnly)) {
        if (dropped?.number !== s.number) dropped = { number: s.number, lines: [] };
        dropped.lines.push(`${LABELS[person[1]]} (Empfänger ${Number(person[2]) + 1}): „${text}“`);
      } else if (el && !el.readOnly) el.value = text;
    }
    if (dropped?.number === s.number) host.querySelector('.vs-rec-side').insertAdjacentHTML('afterbegin', `<p class="vs-bad" role="alert" data-dropped>Die Empfänger wurden inzwischen geändert. Nicht übernommen: ${esc(dropped.lines.join(', '))}</p>`);
  }

  function render(host, s, ctx) {
    const typed = host.querySelector('.vs-rec')?.dataset.number === s.number ? open(host).map((el) => [el.name, el.value]) : [];
    const before = people(host);
    if (dropped && dropped.number !== s.number) dropped = null;
    const tab = host.querySelector('.vs-rec')?.dataset.tab || 'data';
    const unfolded = new Set([...host.querySelectorAll('.vs-rec-side details[open]')].map((d) => d.dataset.fold));
    const file = Number(host.querySelector('.vs-pdf-bar .is-on')?.dataset.file) || 0;
    const pdfSrc = `${s.number}:${s.attachments.map((a) => a.id).join()}`;
    const keep = host.querySelector(`.vs-rec-pdf[data-src="${pdfSrc}"]`); // the PDF is not loaded again after every save
    host.innerHTML = `<div class="vs-rec" data-number="${s.number}" data-tab="${tab}">${head(s, ctx)}
      <div class="vs-tabs" role="tablist">${[['data', 'Angaben'], ['pdf', 'PDF']].map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div>
      <div class="vs-rec-grid"><section class="vs-rec-pdf" data-src="${pdfSrc}" aria-label="Dokument"></section>
      <div class="vs-rec-panel"><section class="vs-rec-side" aria-label="Angaben">${P.deliveries(s)}${P.ways(s)}${P.mail(s)}${P.recipients(s)}${P.address(s)}${P.costs(s, ctx.quote)}${P.approve(s)}${P.after(s)}${P.history(s)}</section></div></div></div>`;
    if (keep) host.querySelector('.vs-rec-pdf').replaceWith(keep); else viewer(host.querySelector('.vs-rec-pdf'), s, file);
    restore(host, s, typed, before);
    lock(host);
    host.querySelectorAll('.vs-rec-side details').forEach((d) => { d.open = unfolded.has(d.dataset.fold) || typed.some(([name]) => d.querySelector(`[name="${name}"]`)); });
    BHSidebarResize.attach(host.querySelector('.vs-rec-panel'), { key: 'dispatch-record-width', min: 380, max: Math.max(560, Math.round(window.innerWidth * 0.6)), side: 'right' });
    const select = host.querySelector('[data-registered]');
    if (select) BHSelectCore.create(select, { value: s.registered, label: 'Einschreiben', searchable: false, disabled: s.sent_ways.post,
      options: [{ value: 'none', label: 'Ohne Einschreiben' }, { value: 'einwurf', label: 'Einwurf-Einschreiben' }, { value: 'einschreiben', label: 'Einschreiben mit Übergabe' }],
      onChange: (v) => ctx.save({ registered: v }) });
  }

  const value = (host, name) => host.querySelector(`[name="${name}"]`)?.value;

  /** One listener for the page; ctx() gives the shipment and actions of the moment. */
  function bind(host, ctx) {
    host.addEventListener('click', async (e) => {
      if (!host.querySelector('.vs-rec')) return;
      const { s, save, run, open, send } = ctx();
      const t = (sel) => e.target.closest(sel);
      if (t('[data-tab][role="tab"]')) { const k = t('[data-tab]').dataset.tab; host.querySelector('.vs-rec').dataset.tab = k; host.querySelectorAll('[role="tab"]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === k)); }
      else if (t('[data-file]')) viewer(host.querySelector('.vs-rec-pdf'), s, Number(t('[data-file]').dataset.file));
      else if (t('[data-way]')) run(t('[data-way]'), () => toggle(s, t('[data-way]').dataset.way));
      else if (t('[data-save-mail]') || t('[data-save-people]')) saveAll(host, s, save);
      else if (t('[data-check]')) run(t('[data-check]'), async () => { const r = await DispatchApi.check(s.number); if (r.checking) { Toast.show('Wird noch geprüft …', 'success'); DispatchSend.watch(r.run, () => run(null, async () => {})); } });
      else if (t('[data-send-one]')) send([s.number]);
      else if (t('[data-delivery="similar"]')) {
        const id = t('[data-delivery]').dataset.id;
        open({ title: 'Als gesendet werten?', body: '<p>Die gefundene E-Mail hat keine Kennung. War es wirklich diese Sendung?</p>', submitLabel: 'Ja, das war diese E-Mail', onSubmit: async () => { await DispatchApi.delivery(s.number, id, 'confirm', { similar: true }); run(null, async () => {}); } });
      } else if (t('[data-delivery]')) { const b = t('[data-delivery]'); run(b, async () => { await DispatchApi.delivery(s.number, b.dataset.id, b.dataset.delivery); if (b.dataset.delivery === 'release') send([s.number]); }); }
      else if (t('[data-archive]')) run(t('[data-archive]'), () => DispatchApi.archive(s.number));
      else if (t('[data-case-sent]')) run(t('[data-case-sent]'), () => DispatchApi.caseSent(s.number));
      else if (t('[data-discard]')) open({ title: 'Sendung verwerfen?', body: `<p>${esc(s.title)}</p>`, submitLabel: 'Verwerfen', danger: true, onSubmit: async () => { await DispatchApi.discard(s.number); run(null, async () => {}); } });
    });
    host.addEventListener('input', () => { if (host.querySelector('.vs-rec')) lock(host); });
  }

  return { render, bind, dirty };
})();
