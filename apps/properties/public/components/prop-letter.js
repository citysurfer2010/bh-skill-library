'use strict';
/**
 * The letter beside the calculation: the whole PDF with its attachments, how it goes out (ways, recipients, the e-mail exactly
 * as it is sent), the attachments, the handover to BH Versand and the fixed wording.
 */
window.PropLetter = (() => {
  const { esc, date } = PropUI;
  const url = (path) => `${window.APP_BASE || ''}${path}`;
  const enc = encodeURIComponent;

  async function request(method, path, body) {
    const r = await fetch(url(path), { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
    const pdf = (r.headers.get('content-type') || '').includes('application/pdf');
    const data = pdf ? await r.blob() : await r.json().catch(() => null);
    if (!r.ok) throw Object.assign(new Error(data?.error || `HTTP ${r.status}`), { status: r.status, data });
    return { data, check: r.headers.get('x-letter-check') };
  }
  const call = async (method, path, body) => (await request(method, path, body)).data;
  const status = (number) => call('GET', `/api/statements/${enc(number)}/letter`);
  const { FOREIGN, button, paperHead, mountPdf, ways, words, editor } = PropLetterView;

  function state(s) {
    const l = s.letter;
    return l ? `Brief ${l.number}, Fassung ${l.revision}, freigegeben am ${date(l.released_at.slice(0, 10))}, ${l.pages} Seiten.` : 'Noch kein Brief freigegeben.';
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

  /**
   * The letter in one dialog. hosts: { head, doc, way, text, problems, attach } (elements); changed(): the statement changed;
   * redraw(): only draw again. loaded() runs whenever ready() may have changed.
   * → { sync(p, { viewing, status, mode, step }, loaded), ready(), problems(), seen(), creditMode(), credit(host), full(),
   *     handOver(), year(done), template(done), forget(), destroy() }
   */
  function panel({ hosts, changed, redraw }) {
    let s = null; let seen = null; let key = ''; let src = ''; let pdf = null; let opts = null; let ticket = 0; let timer = 0; let credit = 'payout'; let full = false; let loaded = () => {};
    const drop = () => { pdf?.destroy(); pdf = null; if (src.startsWith('blob:')) URL.revokeObjectURL(src); src = ''; };
    const part = (title, text) => `<h3>${title}</h3><p class="pr-muted">${esc(text)}</p>`;
    const editable = () => (seen?.mode !== 'letter' && opts.editable ? `<section class="pr-letter pr-part" data-letter>${editor(s)}</section>` : '');
    const without = (text) => { hosts.way.innerHTML = part('Weg und Empfänger', text); hosts.text.innerHTML = part('Betreff und E-Mail', text); };

    function info() {
      if (!seen) return;
      hosts.head.innerHTML = paperHead(seen, s, opts, url(seen.href));
      hosts.problems.innerHTML = seen.problems.map((t) => PropUI.hint(t, 'blocking')).join('');
      hosts.way.innerHTML = ways(seen, s);
      hosts.text.innerHTML = words(seen, full);
      hosts.attach.innerHTML = editable();
    }

    async function load() {
      const wanted = JSON.stringify([s.statement, opts.mode, credit, s.attachments, s.letter?.number, s.letter?.shipment, s.version]);
      if (wanted === key && seen) { info(); return; }
      const mine = ++ticket;
      seen = null; key = wanted;
      if (!pdf) { hosts.head.innerHTML = ''; hosts.doc.innerHTML = '<p class="pr-muted">Lädt …</p>'; without('Lädt …'); }
      loaded();
      try {
        const v = await look(s, opts.mode, credit);
        if (mine !== ticket) return;
        drop();
        src = v.blob ? URL.createObjectURL(v.blob) : url(v.href);
        seen = v;
        hosts.doc.innerHTML = '<div class="pr-nk-pdfhost"></div>';
        pdf = mountPdf(hosts.doc.firstChild, { title: v.mode === 'draft' ? 'Entwurf des Briefs' : 'Brief an den Mieter', url: src });
        info();
        loaded();
      } catch (e) {
        if (mine !== ticket) return;
        drop(); key = ''; hosts.head.innerHTML = ''; hosts.problems.innerHTML = '';
        hosts.doc.innerHTML = PropUI.hint(e.message, 'blocking');
        without('Ohne Vorschau nicht bekannt.');
        hosts.attach.innerHTML = editable();
      }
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

    wire(hosts.attach);

    /** Nothing to look at: the document says why, with what to do about it. */
    function clear(title, html) {
      ticket += 1; drop(); seen = null; key = ''; loaded = () => {};
      hosts.head.innerHTML = ''; hosts.problems.innerHTML = ''; hosts.attach.innerHTML = '';
      hosts.doc.innerHTML = `<div class="pr-nk-empty"><strong>${esc(title)}</strong>${html}</div>`;
      without('Steht fest, sobald es ein Dokument gibt.');
    }

    return {
      /** The document and what goes with it for the computation p: the letter, or why there is nothing to look at. */
      sync(p, { viewing, status, mode, step }, done) {
        if (status && (!viewing || status.letter)) {
          s = status; loaded = done;
          opts = { mode, editable: !viewing, note: p.released ? '' : p.stale ? 'Die Vorschau zeigt den gespeicherten Entwurf. Bitte neu speichern.' : 'Die Abrechnung ist noch nicht freigegeben.' };
          load();
        } else if (p.cancelled) clear('Abrechnung storniert', '<p class="pr-muted">Es wird nichts versendet.</p>');
        else if (viewing) clear('Kein Brief', '<p class="pr-muted">Zu dieser Fassung wurde kein Brief freigegeben.</p>');
        else clear('Noch kein Dokument', `<p class="pr-muted">Als Entwurf speichern, dann steht hier das PDF mit allen Anlagen.</p>${step === 1 ? '<button type="button" class="bh-btn" data-go="save">Als Entwurf speichern</button>' : ''}`);
      },
      ready: () => !!seen && seen.mode === 'draft' && !seen.problems.length,
      problems: () => seen?.mode === 'draft' && !!seen.problems.length,
      seen: () => seen,
      creditMode: () => credit,
      credit(host) {
        if (!host || host.firstChild) return;
        const select = BHSelectCore.create(host, { value: credit, label: 'Guthaben', options: [{ value: 'payout', label: 'Auszahlung' }, { value: 'offset', label: 'Verrechnung mit Mietrückstand' }],
          onChange: (v) => { credit = v; select.update({ value: v }); load(); } });
      },
      full() { full = !full; info(); },
      /** Exactly the released file becomes a shipment in BH Versand; handing over twice makes no second one. → { shipment, notes } */
      async handOver() {
        const out = await call('POST', `/api/statements/${enc(s.statement || '')}/dispatch`, { version: s.version, letter: s.letter.number });
        for (const note of out.notes || []) Toast.show(note, 'error');
        return out;
      },
      year(done) { PropLetterDialogs.year(s, done); },
      template: (done) => PropLetterDialogs.template(async () => { key = ''; await done(); }),
      forget() { key = ''; },
      destroy() { ticket += 1; clearTimeout(timer); drop(); },
    };
  }

  return { call, status, state, panel };
})();
