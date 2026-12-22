'use strict';
/**
 * Step „Anlagen“: what goes behind the letter, to read; a button opens name and pages. Below what can be added.
 *   PropAttach.wire(host, { list(), save(list), jump(index) }) once; .view(m) → html
 */
window.PropAttach = (() => {
  const { esc } = PropUI;
  const svg = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const ICON = { doc: svg('<path d="M14 3H6v18h12V7zM14 3v4h4M9 12h6M9 16h6"/>'), up: svg('<path d="M12 19V5M5 12l7-7 7 7"/>'), down: svg('<path d="M12 5v14M5 12l7 7 7-7"/>'),
    remove: svg('<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14"/>'), find: svg('<circle cx="11" cy="11" r="6"/><path d="M20 20l-4.5-4.5"/>') };
  const WEG = 'Zeigt auch nicht umlagefähige Kosten. Im Brief stehen die umlagefähigen Posten schon einzeln.';
  const what = (label) => (/Heizkosten/.test(label) ? 'Abrechnung des Messdienstes zu Heizung und Warmwasser.' : /Grundsteuer/.test(label) ? 'Bescheid, aus dem die Grundsteuer stammt.'
    : /^Rechnung/.test(label) ? 'Rechnung zu einer übernommenen Reparatur.' : /Hausgeld/.test(label) ? 'Abrechnung der Hausverwaltung.' : 'Beleg zu einem Kostenposten.');
  let editing = null; // document number whose name and pages are open

  const icon = (act, label) => `<button type="button" class="pr-att-icon" data-att="${act}" title="${label}" aria-label="${label}">${ICON[act]}</button>`;
  function pagesText(a, count) {
    if (a.pages) return `Seiten: ${a.pages}`;
    return !count?.total ? 'Alle Seiten' : count.total === 1 ? '1 Seite' : `Alle ${count.total} Seiten`;
  }

  function card(a, i, n, m, editable) {
    const count = m.enclosures?.items.find((x) => x.document_ref === a.document_ref);
    const edit = `<div class="pr-att-edit" data-edit><label class="bh-field"><span class="bh-label">Bezeichnung im Brief</span><input class="bh-input" name="label" maxlength="120" value="${esc(a.label)}"></label>
      <label class="bh-field"><span class="bh-label">Nur bestimmte Seiten</span><input class="bh-input" name="pages" maxlength="200" value="${esc(a.pages)}"><span class="pr-muted">Leer = alle. Beispiel: 1, 3-5</span></label>
      <div class="pr-actions"><button type="button" class="bh-btn bh-btn-primary" data-att="apply">Speichern</button><button type="button" class="bh-btn" data-att="abort">Abbrechen</button></div></div>`;
    return `<li class="pr-att" data-i="${i}" data-ref="${esc(a.document_ref)}"><button type="button" class="pr-att-body" data-att="jump" tabindex="-1" aria-hidden="true">${ICON.doc}<span><strong>${esc(a.label)}</strong><span class="pr-muted">${esc(pagesText(a, count))}</span></span></button>
      <div class="pr-att-tools">${editable ? `${n > 1 && i ? icon('up', 'Nach oben') : ''}${n > 1 && i < n - 1 ? icon('down', 'Nach unten') : ''}${icon('remove', 'Entfernen')}` : ''}</div>
      <div class="pr-att-meta"><a class="pr-link" href="/dms/d/${esc(a.document_ref)}" target="_blank" rel="noopener">${esc(a.document_ref)}</a><button type="button" class="bh-btn" data-att="jump">Im Brief zeigen</button>${editable && editing !== a.document_ref ? '<button type="button" class="bh-btn" data-att="edit">Name und Seiten ändern</button>' : ''}</div>
      ${m.weg.has(a.document_ref) ? PropUI.hint(WEG, 'warning') : ''}${count?.error ? PropUI.hint(count.error, 'blocking') : ''}${editable && editing === a.document_ref ? edit : ''}</li>`;
  }

  /** m: { status, editable, enclosures, pages (of the whole PDF or null), weg: Set of documents } */
  function view(m) {
    const s = m.status;
    if (!s) return '<p class="pr-muted">Erst den Entwurf speichern.</p>';
    const list = m.editable ? s.attachments : s.letter.attachments;
    const counts = m.enclosures?.items || [];
    const enclosed = list.reduce((sum, a) => sum + (counts.find((x) => x.document_ref === a.document_ref)?.count || NaN), 0);
    const total = m.pages && Number.isFinite(enclosed) ? `<p data-total>Der Brief hat ${PropLetterView.pageCount(m.pages - enclosed)}${list.length ? `, mit Anlagen ${PropLetterView.pageCount(m.pages)}` : ''}.</p>` : '';
    const open = m.editable ? s.suggestions.filter((x) => !list.some((a) => a.document_ref === x.document_ref)) : [];
    const added = `<h4 class="pr-nk-h">Wird mitgeschickt</h4>${list.length ? `<ol class="pr-nk-list">${list.map((a, i) => card(a, i, list.length, m, m.editable)).join('')}</ol>${PropUI.hint(`${PropLetterView.FOREIGN} Sonst eine geschwärzte Fassung als eigenes DMS-Dokument anhängen.`, 'info')}` : '<p class="pr-muted">Keine Anlagen.</p>'}`;
    if (!m.editable) return `${total}${added}<p class="pr-muted">Der Brief ist freigegeben. Andere Anlagen gibt es nur mit einer neuen Brieffassung.</p><div class="pr-actions"><button type="button" class="bh-btn" data-go="new-letter">Neue Brieffassung</button></div>`;
    const more = open.map((x) => `<li class="pr-suggest"><span><strong>${esc(x.label)}</strong><span class="pr-muted">${esc(`${what(x.label)} ${x.document_ref}`)}</span></span>
      <button type="button" class="bh-btn" data-att="add" data-ref="${esc(x.document_ref)}" data-label="${esc(x.label)}">Hinzufügen</button></li>`).join('');
    return `${total}${added}<h4 class="pr-nk-h">Weitere Belege hinzufügen</h4>${more ? `<ul>${more}</ul>` : '<p class="pr-muted">Keine weiteren Vorschläge aus den Belegen.</p>'}
      <label class="pr-search"><span class="bh-label">Anderes Dokument suchen</span>${ICON.find}<input class="bh-input" data-search type="search" autocomplete="off" placeholder="Titel oder Nummer im DMS"></label><ul data-found></ul>`;
  }

  function wire(host, { list, save, jump, redraw }) {
    let timer = 0;
    const attempt = async (work) => { try { await work(); } catch (e) { Toast.show(e.message, 'error'); redraw(); } };
    host.addEventListener('input', (e) => {
      if (!e.target.matches('[data-search]')) return;
      const q = e.target.value.trim(); clearTimeout(timer);
      timer = setTimeout(async () => {
        const found = host.querySelector('[data-found]');
        if (!found) return;
        if (q.length < 2) { found.innerHTML = ''; return; }
        try {
          const r = await PropApi.targets('document', q);
          found.innerHTML = r.items.length ? r.items.map((x) => `<li class="pr-suggest"><span><strong>${esc(x.label)}</strong><span class="pr-muted">${esc(x.ref)}</span></span><button type="button" class="bh-btn" data-att="add" data-ref="${esc(x.ref)}" data-label="${esc(x.label)}">Hinzufügen</button></li>`).join('') : '<li class="pr-muted">Nichts gefunden</li>';
        } catch (x) { found.innerHTML = `<li class="pr-muted">${esc(x.message)}</li>`; }
      }, 300);
    });
    host.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest('[data-edit]')) { e.preventDefault(); host.querySelector('[data-att="apply"]').click(); } });
    host.addEventListener('click', (e) => {
      const b = e.target.closest('[data-att]');
      if (!b) return;
      const act = b.dataset.att; const li = b.closest('.pr-att'); const i = Number(li?.dataset.i);
      const next = list().map((a) => ({ ...a }));
      if (act === 'jump') jump(i);
      if (act === 'edit' || act === 'abort') { editing = act === 'edit' ? li.dataset.ref : null; redraw(); }
      if (act === 'add') attempt(() => save([...next, { document_ref: b.dataset.ref, pages: '', label: b.dataset.label.slice(0, 120) }]));
      if (act === 'remove') attempt(() => save(next.filter((_, x) => x !== i)));
      if (act === 'up' || act === 'down') { const j = act === 'up' ? i - 1 : i + 1; [next[i], next[j]] = [next[j], next[i]]; attempt(() => save(next)); }
      if (act === 'apply') {
        for (const name of ['label', 'pages']) next[i][name] = li.querySelector(`[name="${name}"]`).value;
        attempt(async () => { await save(next); editing = null; redraw(); });
      }
    });
  }

  return { view, wire };
})();
