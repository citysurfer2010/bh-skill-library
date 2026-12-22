'use strict';
/**
 * The view "Vorschau" of a released statement: the whole PDF with its attachments, how it goes out (ways, recipients, the
 * e-mail exactly as it is sent), the attachments, the release of the letter by the person, the handover and the fixed wording.
 */
window.PropLetter = (() => {
  const { esc, date } = PropUI;
  const CSS = `
.pr-letter { display: grid; gap: 10px; min-width: 0; }
.pr-letter h4 { margin: 8px 0 0; font-size: 13px; font-weight: 700; }
.pr-letter ol, .pr-letter ul.pr-attach { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.pr-letter li[data-i] { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; }
.pr-letter .bh-input { width: 100%; box-sizing: border-box; min-width: 0; }
.pr-letter .pr-actions { gap: 8px; }`;
  const url = (path) => `${window.APP_BASE || ''}${path}`;
  const enc = encodeURIComponent;
  const narrow = () => window.matchMedia('(max-width: 720px), (max-height: 500px), (pointer: coarse)').matches;

  async function request(method, path, body) {
    const r = await fetch(url(path), { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    const pdf = (r.headers.get('content-type') || '').includes('application/pdf');
    const data = pdf ? await r.blob() : await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(data?.error || `HTTP ${r.status}`), { status: r.status, data });
    return { data, check: r.headers.get('x-letter-check') };
  }
  const call = async (method, path, body) => (await request(method, path, body)).data;
  const status = (number) => call('GET', `/api/statements/${enc(number)}/letter`);
  const button = (act, label, more = '', cls = '') => `<button type="button" class="bh-btn ${cls}" data-letter-act="${act}" ${more}>${esc(label)}</button>`;

  function state(s) {
    const l = s.letter;
    if (!l) return 'Noch kein Brief freigegeben.';
    const sent = l.shipment ? ` An BH Versand übergeben (${l.shipment}), dort prüfen und absenden.` : ' Noch nicht an Versand übergeben.';
    return `Brief ${l.number}, Fassung ${l.revision}, freigegeben am ${date(l.released_at.slice(0, 10))}, ${l.pages} Seiten.${sent}`;
  }

  /** What the person looks at: the released file, or the draft with the hash of exactly the file shown. */
  async function look(s, mode, credit) {
    const n = enc(s.statement);
    if (mode === 'letter') return { mode, pages: s.letter.pages, attachments: s.letter.attachments, send: s.letter.send, href: `/api/statements/${n}/letter.pdf`, problems: [], hints: [] };
    const q = s.total_cents < 0 ? `?credit_mode=${credit}` : '';
    const href = `/api/statements/${n}/letter-preview.pdf${q}`;
    const load = () => Promise.all([call('GET', `/api/statements/${n}/letter-check${q}`), request('GET', href)]);
    let [check, file] = await load();
    if (check.check !== file.check) [check, file] = await load(); // something changed between the two requests
    if (check.check !== file.check) throw new Error('Der Brief ändert sich gerade. Bitte neu laden.');
    return { mode, pages: check.pages, attachments: check.attachments, send: check.send, check: file.check, recipient: check.recipient, problems: check.problems, hints: check.hints, href, blob: file.data };
  }

  const pageCount = (n) => `${n} ${n === 1 ? 'Seite' : 'Seiten'}`;
  /** The PDF embedded where the screen can show it, else a button to open it. */
  function paper(v, src) {
    const draft = v.mode === 'draft';
    const listed = v.attachments.length ? `Anlagen: ${v.attachments.map((a) => `${a.label} (${a.document_ref}${a.pages ? `, S. ${a.pages}` : ''})`).join(', ')}` : 'Keine Anlagen.';
    return `<p class="pr-muted" data-pages>${esc(`${draft ? 'Entwurf' : 'Freigegebener Brief'}, ${pageCount(v.pages)}. ${listed}`)}</p>
      <div class="pr-actions"><a class="bh-btn" href="${esc(url(v.href))}" target="_blank" rel="noopener">${draft ? 'Entwurf ansehen (PDF)' : 'Brief ansehen (PDF)'}</a></div>
      ${narrow() ? '' : `<iframe class="pr-nk-pdf" title="${draft ? 'Entwurf des Briefs' : 'Brief an den Mieter'}" src="${esc(src)}#view=FitH"></iframe>`}`;
  }

  function sending(v, s) {
    const i = v.send;
    const ways = [i.email && 'E-Mail', i.post && (i.registered ? 'Post als Einwurf-Einschreiben' : 'Post')].filter(Boolean).join(' und ');
    const people = i.recipients.map((r) => `<li><strong>${esc(r.name)}</strong>${i.email ? `<span class="pr-muted">${esc(r.email || 'Keine E-Mail-Adresse')}</span>` : ''}${i.post ? `<span class="pr-muted">${esc(r.address || 'Keine Anschrift')}</span>` : ''}</li>`).join('');
    const missing = i.without_email.length ? PropUI.hint(`Es fehlt eine E-Mail-Adresse bei ${i.without_email.join(', ')}.${i.email ? '' : ' Per E-Mail geht nichts raus.'}`, i.email || i.post ? 'warning' : 'blocking') : '';
    const mail = i.email ? `<h4>E-Mail</h4><p data-subject><strong>Betreff:</strong> ${esc(i.subject)}</p>
      <div class="pr-nk-mail${i.html ? '' : ' is-plain'}" data-mail>${i.html || esc(i.text)}</div><p class="pr-muted">Die Signatur hängt Gmail beim Senden an. Anhang: das PDF.</p>` : '';
    return `<h3>So wird es verschickt</h3><p><strong>Weg: ${esc(ways || 'noch keiner')}</strong></p>
      <p class="pr-muted">${s.shipment ? `Maßgeblich ist die Sendung ${esc(s.shipment)} in BH Versand.` : 'Vorschlag; in BH Versand änderbar. Gesendet wird erst dort, mit Ihrem Klick.'}</p>
      <ul class="pr-attach">${people}</ul>${missing}${i.post ? '<p class="pr-muted">Per Post ist der Brief (Seite 1) der Text.</p>' : ''}${mail}`;
  }

  const row = (a, i, n) => `<li data-i="${i}">
    <label class="bh-field"><span class="bh-label">${esc(`Anlage ${i + 1} (${a.document_ref})`)}</span><input class="bh-input" data-field="label" maxlength="120" value="${esc(a.label)}"></label>
    <label class="bh-field"><span class="bh-label">Seiten</span><input class="bh-input" data-field="pages" maxlength="200" placeholder="alle, z. B. 1, 11-16" value="${esc(a.pages)}"></label>
    <div class="pr-actions">${i ? button('up', 'Nach oben') : ''}${i < n - 1 ? button('down', 'Nach unten') : ''}${button('remove', 'Entfernen')}</div></li>`;

  function editor(s) {
    const list = s.attachments;
    const open = s.suggestions.filter((x) => !list.some((a) => a.document_ref === x.document_ref));
    return `<h4>Anlagen</h4>${list.length ? `<ol>${list.map((a, i) => row(a, i, list.length)).join('')}</ol><p class="pr-muted">Seiten auf Daten anderer Eigentümer prüfen. Sonst eine geschwärzte Fassung als eigenes DMS-Dokument anhängen.</p>` : '<p class="pr-muted">Keine Anlagen.</p>'}
      ${open.length ? `<p class="pr-muted">Vorschlag aus den Belegen</p><div class="pr-actions">${open.map((x) => button('add', `${x.label} (${x.document_ref})`, `data-ref="${esc(x.document_ref)}" data-label="${esc(x.label)}"`)).join('')}</div>` : ''}
      <label class="bh-field"><span class="bh-label">Weiteres Dokument aus dem DMS</span><input class="bh-input" data-search type="search" autocomplete="off" placeholder="Titel oder Nummer"></label><div class="pr-actions" data-found></div>
      ${s.total_cents < 0 ? '<div class="bh-field"><span class="bh-label">Guthaben des Mieters</span><div data-credit></div></div>' : ''}`;
  }

  /**
   * The view of one dialog. doc: where the PDF goes; changed(): the statement changed; redraw(): only draw again.
   * → { show(status, { mode, credit, editable }, side, loaded), ready(), release(done), send(done), year(done), template(done), destroy() }
   */
  function panel({ doc, changed, redraw }) {
    if (!document.getElementById('pr-letter-css')) { const s = document.createElement('style'); s.id = 'pr-letter-css'; s.textContent = CSS; document.head.appendChild(s); }
    let s = null; let seen = null; let key = ''; let src = ''; let side = null; let opts = null; let ticket = 0; let timer = 0; let credit = 'payout';
    const drop = () => { if (src.startsWith('blob:')) URL.revokeObjectURL(src); src = ''; };

    function info() {
      if (!seen) return;
      const draft = seen.mode === 'draft';
      const modes = s.letter && opts.editable ? `<div class="pr-actions">${['letter', 'draft'].map((k) => `<button type="button" class="bh-btn" data-doc-mode="${k}" aria-pressed="${seen.mode === k}">${k === 'letter' ? 'Freigegebener Brief' : 'Neuer Entwurf'}</button>`).join('')}</div>` : '';
      side.innerHTML = `<section class="pr-letter" data-letter>${opts.note ? PropUI.hint(opts.note, 'info') : ''}${modes}${seen.problems.map((t) => PropUI.hint(t, 'blocking')).join('')}${sending(seen, s)}${draft && opts.editable ? editor(s) : ''}</section>`;
      const host = side.querySelector('[data-credit]');
      if (!host) return;
      const select = BHSelectCore.create(host, { value: credit, label: 'Guthaben', options: [{ value: 'payout', label: 'Auszahlung' }, { value: 'offset', label: 'Verrechnung mit Mietrückstand' }],
        onChange: (v) => { credit = v; select.update({ value: v }); load(() => {}); } });
    }

    let loaded = () => {};
    async function load(done) {
      loaded = done || loaded;
      const wanted = JSON.stringify([s.statement, opts.mode, credit, s.attachments, s.letter?.number, s.letter?.shipment, s.version]);
      if (wanted === key && seen) { info(); return; }
      const mine = ++ticket;
      seen = null; key = wanted;
      if (!doc.querySelector('.pr-nk-pdf')) doc.innerHTML = '<p class="pr-muted">Lädt …</p>';
      try {
        const v = await look(s, opts.mode, credit);
        if (mine !== ticket) return;
        drop();
        src = v.blob ? URL.createObjectURL(v.blob) : url(v.href);
        seen = v;
        doc.innerHTML = paper(v, src);
        info();
        loaded();
      } catch (e) { if (mine === ticket) { key = ''; doc.innerHTML = PropUI.hint(e.message, 'blocking'); side.innerHTML = opts.editable ? `<section class="pr-letter" data-letter>${editor(s)}</section>` : ''; } }
    }

    const save = async (list) => {
      await call('POST', `/api/statements/${enc(s.statement)}/attachments`, { attachments: list.map(({ document_ref, pages, label }) => ({ document_ref, pages, label })) });
      await changed();
    };
    const attempt = async (work) => { try { await work(); } catch (e) { Toast.show(e.message, 'error'); key = ''; redraw(); } };
    const copy = () => s.attachments.map((a) => ({ ...a }));

    function wire(el) {
      el.addEventListener('change', (e) => {
        const field = e.target.dataset.field;
        const li = e.target.closest('.pr-letter li');
        if (!field || !li) return;
        const list = copy();
        list[Number(li.dataset.i)][field] = e.target.value;
        attempt(() => save(list));
      });
      el.addEventListener('input', (e) => {
        if (!e.target.matches('[data-search]')) return;
        const q = e.target.value.trim(); clearTimeout(timer);
        timer = setTimeout(async () => {
          const found = el.querySelector('[data-found]');
          if (!found) return;
          if (q.length < 2) { found.innerHTML = ''; return; }
          try {
            const r = await PropApi.targets('document', q);
            found.innerHTML = r.items.length ? r.items.map((x) => button('add', `${x.label} (${x.ref})`, `data-ref="${esc(x.ref)}" data-label="${esc(x.label)}"`)).join('') : '<span class="pr-muted">Nichts gefunden</span>';
          } catch (x) { found.innerHTML = `<span class="pr-muted">${esc(x.message)}</span>`; }
        }, 300);
      });
      el.addEventListener('click', (e) => {
        const b = e.target.closest('[data-letter-act]');
        if (!b) return;
        const act = b.dataset.letterAct; const list = copy(); const i = Number(b.closest('li')?.dataset.i);
        if (act === 'add') attempt(() => save([...list, { document_ref: b.dataset.ref, pages: '', label: b.dataset.label.slice(0, 120) }]));
        if (act === 'remove') attempt(() => save(list.filter((_, x) => x !== i)));
        if (act === 'up' || act === 'down') { const j = act === 'up' ? i - 1 : i + 1; [list[i], list[j]] = [list[j], list[i]]; attempt(() => save(list)); }
      });
    }

    return {
      show(next, options, host, done) {
        s = next; opts = options;
        if (host !== side) { side = host; wire(side); }
        load(done);
      },
      ready: () => !!seen && seen.mode === 'draft' && !seen.problems.length,
      release(done) { if (seen) PropLetterDialogs.release(s, seen, credit, async () => { key = ''; await done(); }); },
      async send(done) {
        const out = await call('POST', `/api/statements/${enc(s.statement || '')}/dispatch`, { version: s.version, letter: s.letter.number });
        Toast.show(out.duplicate ? `Schon übergeben: ${out.shipment}` : `An BH Versand übergeben: ${out.shipment}`, 'success');
        for (const note of out.notes || []) Toast.show(note, 'error');
        await done();
      },
      year(done) { PropLetterDialogs.year(s, done); },
      template: (done) => PropLetterDialogs.template(async () => { key = ''; await done(); }),
      destroy() { ticket += 1; clearTimeout(timer); drop(); },
    };
  }

  return { call, status, state, panel };
})();
