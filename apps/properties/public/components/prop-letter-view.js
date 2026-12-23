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

  /** A person of the address book: who, where, and the number that leads to the contact. */
  function person(r) {
    const initials = r.name.split(/\s+/).filter(Boolean).map((w) => w[0]).filter((_, i, all) => !i || i === all.length - 1).join('').toUpperCase();
    const line = (text, none) => `<span class="${text ? '' : 'pr-muted'}">${esc(text || none)}</span>`;
    return `<li class="pr-person"><span class="pr-person-mark" aria-hidden="true">${esc(initials)}</span><div><strong>${esc(r.name)}</strong>${line(r.address, 'Keine Anschrift hinterlegt')}${line(r.email, 'Keine E-Mail-Adresse hinterlegt')}</div>
      ${r.contact ? `<a class="pr-link" href="/contacts/c/${esc(r.contact)}" target="_blank" rel="noopener" title="Im Adressbuch öffnen" aria-label="${esc(`${r.name} im Adressbuch öffnen, ${r.contact}`)}">${esc(r.contact)}</a>` : ''}</li>`;
  }

  /** Way, people, content and the day it has to be there. letter: the released letter in words, deadline: ISO day or null */
  function ways(v, s, { letter = '', deadline = null } = {}) {
    const i = v.send;
    const names = [i.email && 'E-Mail', i.post && (i.registered ? 'Post als Einwurf-Einschreiben' : 'Post')].filter(Boolean).join(' und ');
    const lacking = i.without_email.join(', ');
    const why = !lacking ? '' : i.email ? `Ohne E-Mail-Adresse: ${lacking}` : i.post ? 'Nur per Post, weil keine E-Mail-Adresse hinterlegt ist.' : '';
    const row = (name, value) => (value ? `<div><dt>${name}</dt><dd>${value}</dd></div>` : '');
    const muted = (text) => (text ? `<div class="pr-muted">${esc(text)}</div>` : '');
    const added = v.attachments?.length || s.attachments?.length || 0;
    return `${names ? '' : PropUI.hint(`Es fehlt eine E-Mail-Adresse bei ${lacking}.`, 'blocking')}<dl class="pr-check-list">
      ${row('Versandweg', `<strong>${esc(names || 'Noch keiner')}</strong>${muted(why)}${muted(s.shipment ? `Es gilt, was in der Sendung ${s.shipment} in BH Versand steht.` : 'Lässt sich vor dem Senden noch ändern.')}`)}
      ${row('Empfänger', `<ul class="pr-people">${i.recipients.map(person).join('')}</ul>`)}
      ${row('Inhalt', `${esc(`Abrechnung${added ? ` mit ${added} ${added === 1 ? 'Anlage' : 'Anlagen'}` : ' ohne Anlagen'}, ${pageCount(v.pages)}`)}${letter ? `<div class="pr-muted" data-letter-state>${esc(letter)}</div>` : ''}`)}
      ${row('Frist', deadline ? `Muss bis <strong>${esc(PropUI.date(deadline))}</strong> beim Mieter ankommen` : '')}</dl>`;
  }

  /** The e-mail as it goes out; by post alone the letter is all there is. */
  function words(v) {
    const i = v.send;
    if (!i.email) return '';
    return `<h4 class="pr-nk-h">Text der E-Mail</h4><p data-subject><span class="pr-muted">Betreff</span> <strong>${esc(i.subject)}</strong></p>
      <div class="pr-nk-mail${i.html ? '' : ' is-plain'}" data-mail>${i.html || esc(i.text)}</div><p class="pr-muted">Im Anhang: das PDF. Die Signatur kommt beim Senden dazu.</p>`;
  }

  return { FOREIGN, pageCount, paperHead, mountPdf, ways, words };
})();
