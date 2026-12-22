'use strict';
/** What the letter panel (prop-letter.js) shows: the head above the PDF, the PDF, ways and recipients, the e-mail. */
window.PropLetterView = (() => {
  const { esc } = PropUI;
  const pageCount = (n) => `${n} ${n === 1 ? 'Seite' : 'Seiten'}`;
  const FOREIGN = 'Bitte prüfen, dass die Anlagen keine Daten anderer Eigentümer zeigen.';
  /** Above the PDF: what it is, the two views once a letter is released, and the way to open it on its own. */
  function paperHead(v, s, { editable, note }, href) {
    const modes = s.letter && editable ? `<div class="pr-actions">${['letter', 'draft'].map((k) => `<button type="button" class="bh-btn" data-doc-mode="${k}" aria-pressed="${v.mode === k}">${k === 'letter' ? 'Freigegebener Brief' : 'Neuer Entwurf'}</button>`).join('')}</div>` : '';
    return `${note ? PropUI.hint(note, 'info') : ''}${modes}<p class="pr-muted" data-pages>${esc(`${v.mode === 'draft' ? 'Entwurf' : 'Freigegebener Brief'}, ${pageCount(v.pages)}`)}</p>
      <a class="bh-btn" href="${esc(href)}" target="_blank" rel="noopener" data-pdf-link>PDF ansehen</a>`;
  }
  /**
   * The one place that puts a PDF into the page: without the thumbnail pane, nothing where the screen cannot show it (the
   * button above opens it then). → { destroy() }
   */
  function mountPdf(host, { title, url: src }) {
    host.innerHTML = '<div class="pr-nk-pdf"></div>';
    return BHDocumentViewer.mount(host.firstChild, { documents: [{ title, fileName: `${title}.pdf`, mime: 'application/pdf', url: src }] });
  }

  function ways(v, s) {
    const i = v.send;
    const names = [i.email && 'E-Mail', i.post && (i.registered ? 'Post als Einwurf-Einschreiben' : 'Post')].filter(Boolean).join(' und ');
    const people = i.recipients.map((r) => `<li><strong>${esc(r.name)}</strong>${i.email ? `<span class="pr-muted">${esc(r.email || 'Keine E-Mail-Adresse')}</span>` : ''}${i.post ? `<span class="pr-muted">${esc(r.address || 'Keine Anschrift')}</span>` : ''}</li>`).join('');
    const missing = i.without_email.length ? PropUI.hint(`Es fehlt eine E-Mail-Adresse bei ${i.without_email.join(', ')}.${i.email ? '' : ' Per E-Mail geht nichts raus.'}`, i.email || i.post ? 'warning' : 'blocking') : '';
    return `<h4 class="pr-nk-h">Weg und Empfänger</h4><p><strong>Weg: ${esc(names || 'noch keiner')}</strong></p><ul>${people}</ul>${missing}
      <p class="pr-muted">${s.shipment ? `Maßgeblich ist die Sendung ${esc(s.shipment)} in BH Versand.` : 'Vorschlag; beim Verschicken änderbar.'}</p>`;
  }

  /** The e-mail as it goes out; by post alone the letter is the text. */
  function words(v) {
    const i = v.send;
    const post = i.post ? '<p class="pr-muted">Per Post ist der Brief (Seite 1) der Text.</p>' : '';
    if (!i.email) return `<h4 class="pr-nk-h">Text</h4>${post || '<p class="pr-muted">Ohne Versandweg gibt es keinen Text.</p>'}`;
    return `<h4 class="pr-nk-h">Betreff und E-Mail</h4><p data-subject><strong>Betreff:</strong> ${esc(i.subject)}</p>${post}
      <div class="pr-nk-mail${i.html ? '' : ' is-plain'}" data-mail>${i.html || esc(i.text)}</div><p class="pr-muted">Die Signatur hängt Gmail beim Senden an. Anhang: das PDF.</p>`;
  }

  return { FOREIGN, pageCount, paperHead, mountPdf, ways, words };
})();
