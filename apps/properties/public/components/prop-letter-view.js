'use strict';
/** What the letter panel (prop-letter.js) shows: the head above the PDF, the PDF, ways and recipients, the e-mail, the attachments. */
window.PropLetterView = (() => {
  const { esc } = PropUI;
  const narrow = () => window.matchMedia('(max-width: 720px), (max-height: 500px), (pointer: coarse)').matches;
  const button = (act, label, more = '', cls = '') => `<button type="button" class="bh-btn ${cls}" data-letter-act="${act}" ${more}>${esc(label)}</button>`;
  const pageCount = (n) => `${n} ${n === 1 ? 'Seite' : 'Seiten'}`;
  const FOREIGN = 'Bitte prüfen, dass die Anlagen keine Daten anderer Eigentümer zeigen.';
  /** Above the PDF: what it is, the two views once a letter is released, and the way to open it on its own. */
  function paperHead(v, s, { editable, note }, href) {
    const listed = v.attachments.length ? `Anlagen: ${v.attachments.map((a) => `${a.label} (${a.document_ref}${a.pages ? `, S. ${a.pages}` : ''})`).join(', ')}` : 'Keine Anlagen.';
    const modes = s.letter && editable ? `<div class="pr-actions">${['letter', 'draft'].map((k) => `<button type="button" class="bh-btn" data-doc-mode="${k}" aria-pressed="${v.mode === k}">${k === 'letter' ? 'Freigegebener Brief' : 'Neuer Entwurf'}</button>`).join('')}</div>` : '';
    return `${note ? PropUI.hint(note, 'info') : ''}${v.mode === 'draft' && v.attachments.length ? PropUI.hint(FOREIGN, 'info') : ''}${modes}<p class="pr-muted" data-pages>${esc(`${v.mode === 'draft' ? 'Entwurf' : 'Freigegebener Brief'}, ${pageCount(v.pages)}. ${listed}`)}</p>
      <a class="bh-btn" href="${esc(href)}" target="_blank" rel="noopener" data-pdf-link>PDF ansehen</a>`;
  }
  /**
   * The one place that puts a PDF into the page: without the thumbnail pane, nothing where the screen cannot show it (the
   * button above opens it then). → { destroy() }
   */
  function mountPdf(host, { title, url: src }) {
    host.innerHTML = narrow() ? '' : `<iframe class="pr-nk-pdf" title="${esc(title)}" src="${esc(src)}#navpanes=0&view=FitH"></iframe>`;
    return { destroy() { host.innerHTML = ''; } };
  }

  function ways(v, s) {
    const i = v.send;
    const names = [i.email && 'E-Mail', i.post && (i.registered ? 'Post als Einwurf-Einschreiben' : 'Post')].filter(Boolean).join(' und ');
    const people = i.recipients.map((r) => `<li><strong>${esc(r.name)}</strong>${i.email ? `<span class="pr-muted">${esc(r.email || 'Keine E-Mail-Adresse')}</span>` : ''}${i.post ? `<span class="pr-muted">${esc(r.address || 'Keine Anschrift')}</span>` : ''}</li>`).join('');
    const missing = i.without_email.length ? PropUI.hint(`Es fehlt eine E-Mail-Adresse bei ${i.without_email.join(', ')}.${i.email ? '' : ' Per E-Mail geht nichts raus.'}`, i.email || i.post ? 'warning' : 'blocking') : '';
    return `<h3>Weg und Empfänger</h3><p><strong>Weg: ${esc(names || 'noch keiner')}</strong></p><ul>${people}</ul>${missing}
      <p class="pr-muted">${s.shipment ? `Maßgeblich ist die Sendung ${esc(s.shipment)} in BH Versand.` : 'Vorschlag; beim Verschicken änderbar.'}</p>`;
  }

  /** The e-mail as it goes out; by post alone the letter is the text. */
  function words(v, full) {
    const i = v.send;
    const post = i.post ? '<p class="pr-muted">Per Post ist der Brief (Seite 1) der Text.</p>' : '';
    if (!i.email) return `<h3>Text</h3>${post || '<p class="pr-muted">Ohne Versandweg gibt es keinen Text.</p>'}`;
    return `<div class="pr-nk-texthead"><h3>Betreff und E-Mail</h3><button type="button" class="bh-btn${full ? ' is-full' : ''}" data-full aria-expanded="${full}">${full ? 'Weniger zeigen' : 'Ganzen Text zeigen'}</button></div>
      <p data-subject><strong>Betreff:</strong> ${esc(i.subject)}</p>${post}
      <div class="pr-nk-mail${i.html ? '' : ' is-plain'}" data-mail>${i.html || esc(i.text)}</div><p class="pr-muted">Die Signatur hängt Gmail beim Senden an. Anhang: das PDF.</p>`;
  }

  const row = (a, i, n) => `<li data-i="${i}">
    <label class="bh-field"><span class="bh-label">${esc(`Anlage ${i + 1} (${a.document_ref})`)}</span><input class="bh-input" data-field="label" maxlength="120" value="${esc(a.label)}"></label>
    <label class="bh-field"><span class="bh-label">Seiten</span><input class="bh-input" data-field="pages" maxlength="200" placeholder="alle, z. B. 1, 11-16" value="${esc(a.pages)}"></label>
    <div class="pr-actions">${i ? button('up', 'Nach oben') : ''}${i < n - 1 ? button('down', 'Nach unten') : ''}${button('remove', 'Entfernen')}</div></li>`;

  function editor(s) {
    const list = s.attachments;
    const open = s.suggestions.filter((x) => !list.some((a) => a.document_ref === x.document_ref));
    return `<h4>Anlagen</h4>${list.length ? `<ol>${list.map((a, i) => row(a, i, list.length)).join('')}</ol><p class="pr-muted">Zeigt eine Seite Daten anderer Eigentümer: eine geschwärzte Fassung als eigenes DMS-Dokument anhängen.</p>` : '<p class="pr-muted">Keine Anlagen.</p>'}
      ${open.length ? `<p class="pr-muted">Vorschlag aus den Belegen</p><div class="pr-actions">${open.map((x) => button('add', `${x.label} (${x.document_ref})`, `data-ref="${esc(x.document_ref)}" data-label="${esc(x.label)}"`)).join('')}</div>` : ''}
      <label class="bh-field"><span class="bh-label">Weiteres Dokument aus dem DMS</span><input class="bh-input" data-search type="search" autocomplete="off" placeholder="Titel oder Nummer"></label><div class="pr-actions" data-found></div>`;
  }

  return { FOREIGN, button, paperHead, mountPdf, ways, words, editor };
})();
