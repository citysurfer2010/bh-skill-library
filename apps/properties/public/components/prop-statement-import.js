'use strict';
/**
 * Reads the rows of the stored owners' statement into the draft (lib/house-money-import.js). A draft without any row starts by itself;
 * what does not add up is shown with every row that was read, and only exactly this reading can be taken over in spite of it.
 * m.reading: null | 'busy' | { problems, rows, id } | { error } | { done: [text] }
 */
window.PropItemImport = (() => {
  const { esc, euro } = PropUI;
  const STATE = { new: 'Neu', known: 'Schon da', metered: 'Rechnet der Messdienst ab' };
  const papers = (m) => (m.receipts?.receipts || []).filter((r) => r.kind === 'weg');
  const paperOf = (m) => papers(m).find((r) => r.document_ref) || null;
  const list = (texts) => `<ul>${texts.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;

  const rows = (read) => `<ul class="pr-read-rows" aria-label="Gelesene Zeilen">${read.map((r) => `<li><span>${esc(r.title)}<span class="pr-muted">${r.allocatable ? 'In der Abrechnung' : 'Ausgeblendet'} · ${STATE[r.state]}</span></span><span class="pr-num">${esc(euro(r.amount_cents))}</span></li>`).join('')}</ul>`;

  /** What somebody took over in spite of open questions stays in sight until it was compared. */
  function open(m) {
    const notes = papers(m).filter((r) => r.paper_note).map((r) => r.paper_note);
    return notes.length ? `<div class="pr-hint is-warning" data-read-open><strong>Beim Einlesen blieb offen:</strong>${list(notes.flatMap((n) => n.split(' · ')))}<div class="pr-actions"><button type="button" class="bh-btn" data-read-settled>Verglichen, stimmt so</button></div></div>` : '';
  }

  /** Above the lines while there is something to read or say, else a button below them. */
  function view(m, place) {
    const paper = paperOf(m);
    if (!paper) return '';
    const r = m.reading; const said = place === 'end' ? '' : open(m);
    const quiet = !r && paper.items.length > 0;
    if ((place === 'end') !== quiet) return said;
    if (r === 'busy') return `${said}<p class="pr-hint" role="status" data-reading>Die Hausgeldabrechnung wird gelesen und nachgerechnet. Das dauert bis zu zwei Minuten.</p>`;
    const again = (label) => `<button type="button" class="bh-btn" data-read>${label}</button>`;
    const shut = '<button type="button" class="bh-btn" data-read-close>Schließen</button>';
    if (!r) return `${said}${again(paper.items.length ? 'Zeilen neu einlesen' : 'Zeilen aus der Hausgeldabrechnung einlesen')}`;
    if (r.done) return `${said}<div class="pr-hint" role="status" data-read-done>${r.done.map((t) => `<p>${esc(t)}</p>`).join('')}<div class="pr-actions">${shut}</div></div>`;
    if (r.error) return `${said}<div class="pr-hint is-warning" role="status" data-read-problems><strong>Das Einlesen hat nicht geklappt.</strong> ${esc(r.error)}<div class="pr-actions">${again('Noch einmal versuchen')}${shut}</div></div>`;
    return `${said}<div class="pr-hint is-warning" role="status" data-read-problems><strong>Noch nichts übernommen, bitte mit dem Beleg vergleichen:</strong>${list(r.problems)}${r.rows.length ? rows(r.rows) : ''}
      <div class="pr-actions">${r.rows.length ? '<button type="button" class="bh-btn" data-read="accept">Diese Zeilen trotzdem übernehmen</button>' : ''}${shut}</div></div>`;
  }

  /** Asks until the paper is read; a draft that was changed meanwhile is simply asked for again. */
  async function ask(deps, m, body) {
    for (let tries = 0; deps.m === m;) {
      try {
        const out = await PropLetter.call('POST', `/api/statements/${encodeURIComponent(m.p.statement.number)}/house-money`, { version: m.p.statement.version, ...body });
        if (!out.reading) return out;
      } catch (e) {
        if (e.data?.code !== 'version' || (tries += 1) > 3) throw e;
        await deps.changed();
      }
    }
    return null; // another statement is shown; the server keeps what it read
  }

  function told(written) {
    const added = written.reduce((s, h) => s + h.added, 0); const skipped = written.flatMap((h) => h.skipped);
    return [added ? `${added} ${added === 1 ? 'Zeile' : 'Zeilen'} aus der Hausgeldabrechnung übernommen. Schon vorhandene Zeilen sind unverändert.` : 'Alle Zeilen sind schon da, es wurde nichts geändert.',
      skipped.length ? `Nicht übernommen, weil der Messdienst sie abrechnet: ${skipped.join(', ')}.` : ''].filter(Boolean);
  }

  async function start(deps, body = {}) {
    const { m } = deps;
    if (m.reading === 'busy') return;
    m.reading = 'busy'; m.tried = true; deps.render();
    let next = null;
    try {
      const out = await ask(deps, m, body);
      if (!out) { m.reading = null; return; }
      const waiting = (out.house_money || []).filter((h) => !h.written); const written = (out.house_money || []).filter((h) => h.written);
      if (waiting.length) next = { problems: waiting.flatMap((h) => h.problems), rows: waiting.flatMap((h) => h.rows), id: waiting.map((h) => h.reading).join(',') };
      else if (written.length) next = { done: told(written) };
      if (written.length || body.settled) { if (!body.settled) m.passed.delete('check'); await deps.changed(); await m.loading; }
    } catch (e) { next = { error: e.message }; }
    m.reading = next;
    if (deps.m === m) deps.render();
  }

  /** A draft with the paper but without rows: nobody has to ask for them. */
  function auto(deps) {
    const { m } = deps; const paper = paperOf(m);
    if (paper && !paper.items.length && !m.tried && PropStatementItems.editable(m.p, m)) start(deps);
  }

  function wire(host, deps) {
    host.addEventListener('click', (e) => {
      if (e.target.closest('[data-read-close]')) { deps.m.reading = null; deps.render(); return; }
      if (e.target.closest('[data-read-settled]')) { start(deps, { settled: true }); return; }
      const b = e.target.closest('[data-read]');
      if (b) start(deps, b.dataset.read === 'accept' ? { accept: deps.m.reading.id } : {});
    });
  }

  return { view, wire, auto, open };
})();
