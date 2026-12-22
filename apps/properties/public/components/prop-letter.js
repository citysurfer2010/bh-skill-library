'use strict';
/** The letter of a released statement: draft and released PDF, attachments, release by the person, handover to BH Versand and the fixed wording. */
window.PropLetter = (() => {
  const { esc, euro, date } = PropUI;
  const CSS = `
.pr-letter { display: grid; gap: 12px; min-width: 0; margin-top: 24px; padding-top: 12px; border-top: 1px solid var(--bh-border); }
.pr-letter h4 ~ h4 { margin-top: 12px; }
.pr-letter h4 { margin: 0; font-size: 13px; font-weight: 700; }
.pr-letter ol, .pr-letter ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.pr-letter li { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto; gap: 6px; align-items: end; }
.pr-letter .bh-input { width: 100%; box-sizing: border-box; min-width: 0; }
.pr-letter a.bh-btn { text-decoration: none; }
@media (max-width: 720px) { .pr-letter li { grid-template-columns: minmax(0, 1fr); } .pr-letter .bh-btn, .pr-letter .bh-input { min-height: 44px; } }`;
  const url = (path) => `${window.APP_BASE || ''}${path}`;
  const enc = encodeURIComponent;

  async function call(method, path, body) {
    const r = await fetch(url(path), { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    const pdf = (r.headers.get('content-type') || '').includes('application/pdf');
    const data = pdf ? await r.blob() : await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(data?.error || `HTTP ${r.status}`), { status: r.status, data });
    return data;
  }
  const button = (act, label, more = '', cls = '') => `<button type="button" class="bh-btn ${cls}" data-letter-act="${act}" ${more}>${esc(label)}</button>`;
  const link = (href, label) => `<a class="bh-btn" href="${esc(url(href))}" target="_blank" rel="noopener">${esc(label)}</a>`;

  function state(s) {
    const l = s.letter;
    if (!l) return 'Noch kein Brief freigegeben.';
    const sent = l.shipment ? ` An BH Versand übergeben (${l.shipment}), dort prüfen und absenden.` : ' Noch nicht an Versand übergeben.';
    return `Brief ${l.number}, Fassung ${l.revision}, freigegeben am ${date(l.released_at.slice(0, 10))}, ${l.pages} Seiten.${sent}`;
  }

  const row = (a, i, n) => `<li data-i="${i}">
    <label class="bh-field"><span class="bh-label">${esc(`Anlage ${i + 1} (${a.document_ref})`)}</span><input class="bh-input" data-field="label" maxlength="120" value="${esc(a.label)}"></label>
    <label class="bh-field"><span class="bh-label">Seiten</span><input class="bh-input" data-field="pages" maxlength="200" placeholder="alle, z. B. 1, 11-16" value="${esc(a.pages)}"></label>
    <div class="pr-actions">${i ? button('up', 'Nach oben') : ''}${i < n - 1 ? button('down', 'Nach unten') : ''}${button('remove', 'Entfernen')}</div></li>`;

  function draw(panel, s, mode) {
    const n = enc(s.statement);
    const list = s.attachments;
    const open = s.suggestions.filter((x) => !list.some((a) => a.document_ref === x.document_ref));
    const query = s.total_cents < 0 ? `?credit_mode=${mode}` : '';
    panel.innerHTML = `<h4>Brief an den Mieter</h4><p class="pr-muted">${esc(state(s))}</p>
      <div class="pr-actions">${s.letter ? link(`/api/statements/${n}/letter.pdf`, 'Brief ansehen (PDF)') : ''}${s.released ? link(`/api/statements/${n}/letter-preview.pdf${query}`, 'Entwurf ansehen (PDF)') : ''}</div>
      <h4>Anlagen</h4>${list.length ? `<ol>${list.map((a, i) => row(a, i, list.length)).join('')}</ol><p class="pr-muted">Seiten auf Daten anderer Eigentümer prüfen. Sonst eine geschwärzte Fassung als eigenes DMS-Dokument anhängen.</p>` : '<p class="pr-muted">Keine Anlagen.</p>'}
      ${open.length ? `<p class="pr-muted">Vorschlag aus den Belegen</p><div class="pr-actions">${open.map((x) => button('add', `${x.label} (${x.document_ref})`, `data-ref="${esc(x.document_ref)}" data-label="${esc(x.label)}"`)).join('')}</div>` : ''}
      <label class="bh-field"><span class="bh-label">Weiteres Dokument aus dem DMS</span><input class="bh-input" data-search type="search" autocomplete="off" placeholder="Titel oder Nummer"></label><div class="pr-actions" data-found></div>
      ${s.total_cents < 0 ? `<div class="bh-field"><span class="bh-label">Guthaben des Mieters</span><div data-credit></div></div>` : ''}
      <div class="pr-actions">${button('release', s.letter ? 'Neue Brieffassung freigeben' : 'Brief freigeben', '', s.letter ? '' : 'bh-btn-primary')}
        ${s.letter ? button('send', 'An Versand übergeben', '', 'bh-btn-primary') : ''}${button('year', `Alle offenen Briefe ${s.year} übergeben`)}${button('template', 'Vorlagentext')}</div>`;
  }

  function templateDialog(done) {
    call('GET', '/api/letter-template').then((t) => {
      const fields = t.fields.map((f) => `<label class="bh-field"><span class="bh-label">${esc(f.label)}${f.value !== f.standard ? ' (geändert)' : ''}</span>
        <textarea class="bh-input" name="${esc(f.key)}" rows="${f.value.length > 200 ? 8 : 2}">${esc(f.value)}</textarea></label>`).join('');
      const names = Object.keys(t.placeholders).map((k) => `{${k}}`).join(' ');
      const texts = (form) => Object.fromEntries(t.fields.map((f) => [f.key, form.elements[f.key].value]));
      BHModal.open({ title: 'Vorlagentext des Briefs', submitLabel: 'Speichern',
        body: `<p class="pr-muted">${esc(`Platzhalter: ${names}`)}</p><div class="pr-actions"><button type="button" class="bh-btn" data-preview-template>Vorschau (PDF)</button>
          <button type="button" class="bh-btn" data-reset-template>Standard wiederherstellen</button></div>${fields}`,
        onOpen: (d) => {
          d.querySelector('[data-preview-template]').addEventListener('click', async () => {
            const tab = window.open('', '_blank'); // opened on the click, else the browser blocks it
            try { const blob = await call('POST', '/api/letter-template/preview.pdf', { texts: texts(d.querySelector('form')) }); tab.location = URL.createObjectURL(blob); } catch (e) { tab?.close(); Toast.show(e.message, 'error'); }
          });
          d.querySelector('[data-reset-template]').addEventListener('click', () => {
            const form = d.querySelector('form');
            for (const f of t.fields) form.elements[f.key].value = f.standard;
            Toast.show('Standardtexte eingesetzt, noch speichern', 'success');
          });
        },
        onSubmit: async (form) => { await call('POST', '/api/letter-template', { texts: texts(form) }); Toast.show('Vorlage gespeichert', 'success'); await done(); } });
    }).catch((e) => Toast.show(e.message, 'error'));
  }

  async function releaseDialog(s, mode, done) {
    const n = enc(s.statement);
    const check = await call('GET', `/api/statements/${n}/letter-check${s.total_cents < 0 ? `?credit_mode=${mode}` : ''}`);
    if (check.problems.length) throw new Error(check.problems.join(' '));
    const seen = `<p class="pr-muted">${esc(`Anschrift im Fenster: ${check.recipient.join(', ')}`)}</p>${check.hints.map((h) => PropUI.hint(h)).join('')}`;
    const confirm = s.attachments.length ? '<label class="pr-check"><input type="checkbox" name="pages"> Seiten auf Daten anderer Eigentümer geprüft</label>' : '';
    BHModal.open({ title: 'Brief freigeben', submitLabel: 'Freigeben',
      body: `<p>${esc(`Das PDF zu ${s.statement} (${check.pages} Seiten${s.total_cents ? `, ${PropUI.outcome(s.total_cents)}` : ''}) wird jetzt erzeugt und fest gespeichert. Es wird nichts versendet.`)}</p>${seen}${confirm}`,
      onSubmit: async (form) => {
        if (s.attachments.length && !form.elements.pages.checked) throw new Error('Bitte bestätigen, dass die Seiten geprüft sind');
        await call('POST', `/api/statements/${n}/letter`, { previous: s.letter?.number || null, check: check.check, confirm_pages_checked: !!s.attachments.length, ...(s.total_cents < 0 ? { credit_mode: mode } : {}) });
        Toast.show('Brief freigegeben', 'success'); await done();
      } });
  }

  function yearDialog(s, done) {
    BHModal.open({ title: `Offene Briefe ${s.year} übergeben`, submitLabel: 'Übergeben', busyLabel: 'Übergibt …',
      body: '<p>Jeder freigegebene, noch nicht übergebene Brief des Jahres wird als Sendung an BH Versand gegeben. Dort wird geprüft und abgesendet.</p>',
      onSubmit: async () => {
        const out = await call('POST', '/api/letters/dispatch', { year: s.year });
        await done();
        const each = [...out.handed_over.map((x) => [x, [`Sendung ${x.shipment}`, ...x.notes].join('. ')]), ...out.open.map((x) => [x, `offen: ${x.reason}`])]
          .map(([x, what]) => `<li>${esc(`${x.tenant} (${x.statement}): ${what}`)}</li>`).join('');
        // only a result: nothing left to cancel
        return { next: { title: `${out.handed_over.length} übergeben, ${out.open.length} offen`, body: each ? `<ul>${each}</ul>` : '<p>Nichts offen.</p>', submitLabel: 'Schließen',
          onOpen: (d) => d.querySelector('[data-cancel]').remove(), onSubmit: async () => {} } };
      } });
  }

  function wire(panel) {
    let timer = 0;
    const load = async () => { panel.status = await call('GET', `/api/statements/${enc(panel.number)}/letter`); draw(panel, panel.status, panel.mode); credit(); };
    const credit = () => {
      const host = panel.querySelector('[data-credit]');
      if (!host) return;
      const select = BHSelectCore.create(host, { value: panel.mode, label: 'Guthaben', options: [{ value: 'payout', label: 'Auszahlung' }, { value: 'offset', label: 'Verrechnung mit Mietrückstand' }],
        onChange: (v) => { panel.mode = v; select.update({ value: v }); draw(panel, panel.status, v); credit(); } });
    };
    const save = async (list) => { panel.status = await call('POST', `/api/statements/${enc(panel.number)}/attachments`, { attachments: list.map(({ document_ref, pages, label }) => ({ document_ref, pages, label })) }); draw(panel, panel.status, panel.mode); credit(); };
    const attempt = async (work) => { try { await work(); } catch (e) { Toast.show(e.message, 'error'); await load().catch(() => {}); } };

    panel.addEventListener('change', (e) => {
      const field = e.target.dataset.field;
      if (!field) return;
      const list = panel.status.attachments.map((a) => ({ ...a }));
      list[Number(e.target.closest('li').dataset.i)][field] = e.target.value;
      attempt(() => save(list));
    });
    panel.addEventListener('input', (e) => {
      if (!e.target.matches('[data-search]')) return;
      const q = e.target.value.trim(); clearTimeout(timer);
      timer = setTimeout(async () => {
        const found = panel.querySelector('[data-found]');
        if (q.length < 2) { found.innerHTML = ''; return; }
        try {
          const r = await PropApi.targets('document', q);
          found.innerHTML = r.items.length ? r.items.map((x) => button('add', `${x.label} (${x.ref})`, `data-ref="${esc(x.ref)}" data-label="${esc(x.label)}"`)).join('') : '<span class="pr-muted">Nichts gefunden</span>';
        } catch (x) { found.innerHTML = `<span class="pr-muted">${esc(x.message)}</span>`; }
      }, 300);
    });
    panel.addEventListener('click', (e) => {
      const el = e.target.closest('[data-letter-act]');
      if (!el) return;
      e.stopPropagation();
      const s = panel.status; const act = el.dataset.letterAct; const list = s.attachments.map((a) => ({ ...a }));
      const i = Number(el.closest('li')?.dataset.i);
      if (act === 'add') attempt(() => save([...list, { document_ref: el.dataset.ref, pages: '', label: el.dataset.label.slice(0, 120) }]));
      if (act === 'remove') attempt(() => save(list.filter((_, x) => x !== i)));
      if (act === 'up' || act === 'down') { const j = act === 'up' ? i - 1 : i + 1; [list[i], list[j]] = [list[j], list[i]]; attempt(() => save(list)); }
      if (act === 'release') attempt(() => releaseDialog(s, panel.mode, load));
      if (act === 'year') yearDialog(s, () => panel.changed());
      if (act === 'template') templateDialog(load);
      if (act === 'send') {
        el.disabled = true;
        attempt(async () => {
          const out = await call('POST', `/api/statements/${enc(panel.number)}/dispatch`, { version: s.version, letter: s.letter.number });
          Toast.show(out.duplicate ? `Schon übergeben: ${out.shipment}` : `An BH Versand übergeben: ${out.shipment}`, 'success');
          for (const note of out.notes || []) Toast.show(note, 'error');
          await panel.changed();
        });
      }
    });
    panel.load = load;
  }

  /** Called on every redraw of the preview: number of the released statement on screen or null; changed redraws the preview after a handover. */
  function attach(box, number, changed) {
    let panel = box.querySelector('[data-letter]');
    if (!number) { panel?.remove(); return; }
    if (!document.getElementById('pr-letter-css')) { const s = document.createElement('style'); s.id = 'pr-letter-css'; s.textContent = CSS; document.head.appendChild(s); }
    if (!panel) {
      panel = document.createElement('section'); panel.className = 'pr-letter'; panel.dataset.letter = ''; panel.mode = 'payout';
      box.appendChild(panel); wire(panel);
    }
    panel.number = number; panel.changed = changed;
    panel.load().catch((e) => { panel.innerHTML = PropUI.hint(e.message, 'blocking'); });
  }

  return { attach };
})();
