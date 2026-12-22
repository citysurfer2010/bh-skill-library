'use strict';
/**
 * The letter beside the steps: the whole PDF with its attachments, what the person has seen of it (the steps show it), saving
 * the attachments, the handover to BH Versand and the fixed wording.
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
  const { paperHead, mountPdf } = PropLetterView;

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
    return { mode, pages: check.pages, attachments: check.attachments, send: check.send, due_on: check.due_on, check: file.check, recipient: check.recipient, problems: check.problems, hints: check.hints, href, blob: file.data };
  }

  /**
   * The letter in one dialog. hosts: { head, doc } (elements); redraw(): the steps draw again, whenever ready() may have changed.
   * → { sync(p, { viewing, status, mode }), ready(), seen(), failed(), creditMode(), credit(host), page(n), save(list), handOver(), year(done), template(done), forget(), destroy() }
   */
  function panel({ hosts, changed, redraw }) {
    let s = null; let seen = null; let key = ''; let src = ''; let pdf = null; let opts = null; let ticket = 0; let credit = 'payout'; let error = '';
    const drop = () => { pdf?.destroy(); pdf = null; if (src.startsWith('blob:')) URL.revokeObjectURL(src); src = ''; };
    const head = () => { if (seen) hosts.head.innerHTML = paperHead(seen, s, opts, url(seen.href)); };

    async function load() {
      const wanted = JSON.stringify([s.statement, opts.mode, credit, s.attachments, s.letter?.number, s.letter?.shipment, s.version]);
      if (wanted === key) { head(); return; }
      const mine = ++ticket;
      seen = null; key = wanted; error = '';
      if (!pdf) { hosts.head.innerHTML = ''; hosts.doc.innerHTML = '<p class="pr-muted">Lädt …</p>'; }
      try {
        const v = await look(s, opts.mode, credit);
        if (mine !== ticket) return;
        drop();
        src = v.blob ? URL.createObjectURL(v.blob) : url(v.href);
        seen = v;
        hosts.doc.innerHTML = '<div class="pr-nk-pdfhost"></div>';
        pdf = mountPdf(hosts.doc.firstChild, { title: v.mode === 'draft' ? 'Entwurf des Briefs' : 'Brief an den Mieter', url: src });
        head();
      } catch (e) {
        if (mine !== ticket) return;
        drop(); error = e.message; hosts.head.innerHTML = '';
        hosts.doc.innerHTML = PropUI.hint(e.message, 'blocking');
      }
      redraw();
    }

    /** Nothing to look at: the document says why. */
    function clear(title, text) {
      ticket += 1; drop(); seen = null; key = ''; error = '';
      hosts.head.innerHTML = '';
      hosts.doc.innerHTML = `<div class="pr-nk-empty"><strong>${esc(title)}</strong><p class="pr-muted">${esc(text)}</p></div>`;
    }

    return {
      /** The document for the computation p: the letter, or why there is nothing to look at. */
      sync(p, { viewing, status, mode }) {
        if (status && (!viewing || status.letter)) {
          s = status;
          opts = { mode, editable: !viewing, note: !p.released && p.stale ? 'Die Vorschau zeigt den gespeicherten Entwurf. Bitte neu speichern.' : '' };
          load();
        } else if (p.cancelled) clear('Abrechnung storniert', 'Es wird nichts versendet.');
        else if (viewing) clear('Kein Brief', 'Zu dieser Fassung wurde kein Brief freigegeben.');
        else clear('Noch kein Brief', 'Als Entwurf speichern, dann steht hier das PDF mit allen Anlagen.');
      },
      ready: () => !!seen && seen.mode === 'draft' && !seen.problems.length,
      seen: () => seen,
      failed: () => error,
      creditMode: () => credit,
      credit(host) {
        if (!host || host.firstChild) return;
        const select = BHSelectCore.create(host, { value: credit, label: 'Guthaben', options: [{ value: 'payout', label: 'Auszahlung' }, { value: 'offset', label: 'Verrechnung mit Mietrückstand' }],
          onChange: (v) => { credit = v; select.update({ value: v }); load(); redraw(); } });
      },
      page: (n) => pdf?.page(n),
      async save(list) {
        await call('POST', `/api/statements/${enc(s.statement)}/attachments`, { attachments: list.map(({ document_ref, pages, label }) => ({ document_ref, pages, label })) });
        await changed();
      },
      /** Exactly the released file becomes a shipment in BH Versand; handing over twice makes no second one. → { shipment, notes } */
      async handOver() {
        const out = await call('POST', `/api/statements/${enc(s.statement || '')}/dispatch`, { version: s.version, letter: s.letter.number });
        for (const note of out.notes || []) Toast.show(note, 'error');
        return out;
      },
      year(done) { PropLetterDialogs.year(s, done); },
      template: (done) => PropLetterDialogs.template(async () => { key = ''; await done(); }),
      forget() { key = ''; },
      destroy() { ticket += 1; drop(); },
    };
  }

  return { call, status, state, panel };
})();
