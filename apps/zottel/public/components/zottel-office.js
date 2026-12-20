'use strict';
/** Card previews for a new table, letter or photo PDF: what the file will look like, not its raw data. */
window.ZottelOffice = (() => {
  const esc = (s) => AppShell.esc(s);
  const MAX_ROWS = 8;
  const lines = (v) => (Array.isArray(v) ? v : String(v ?? '').split('\n')).filter(Boolean);
  const euro = (v) => { const n = typeof v === 'number' ? v : null; return n === null ? String(v ?? '') : `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`; };
  const shown = (col, v) => (col.type === 'euro' ? euro(v) : col.type === 'check' ? (v === true || /^(ja|x|true|1)$/i.test(String(v)) ? 'Ja' : 'Nein') : String(v ?? ''));

  function table(args) {
    const sheets = Array.isArray(args.sheets) ? args.sheets : [];
    const parts = sheets.slice(0, 3).map((s) => {
      const cols = Array.isArray(s.columns) ? s.columns : []; const rows = Array.isArray(s.rows) ? s.rows : [];
      const head = cols.map((c) => `<th${['euro', 'number', 'percent'].includes(c.type) ? ' class="zt-num"' : ''}>${esc(c.title)}</th>`).join('');
      const body = rows.slice(0, MAX_ROWS).map((r) => `<tr>${cols.map((c, i) => `<td${['euro', 'number', 'percent'].includes(c.type) ? ' class="zt-num"' : ''}>${esc(shown(c, r[i]))}</td>`).join('')}</tr>`).join('');
      const more = rows.length > MAX_ROWS ? `<p class="zt-card-hint">und ${rows.length - MAX_ROWS} weitere Zeilen</p>` : '';
      return `${sheets.length > 1 ? `<p class="zt-office-sheet">${esc(s.name || 'Blatt')}</p>` : ''}<div class="zt-office-scroll"><table class="zt-office-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>${more}${s.totals ? '<p class="zt-card-hint">Mit Summenzeile</p>' : ''}`; // table-exempt: Vorschau der neuen Google Tabelle auf der Karte (Dokumentinhalt, keine App-Liste)
    });
    return `<p class="zt-office-name">${esc(args.title || 'Tabelle')}</p>${parts.join('')}<p class="zt-card-hint">Google Tabelle mit deutschen Zahlen- und Datumsformaten, Kopfzeile mit Filter.</p>`;
  }

  const contact = (c) => (c && typeof c === 'object' ? [c.name && `Ansprechpartner: ${c.name}`, c.phone && `Telefon: ${c.phone}`, c.email && `E-Mail: ${c.email}`].filter(Boolean).map((x) => `<small>${esc(x)}</small><br>`).join('') : '');
  function letter(args) {
    const para = String(args.body || '').trim().split(/\n\s*\n/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
    return `<div class="zt-letter"><p class="zt-letter-from">${lines(args.sender).map(esc).join(' · ')}</p><p>${lines(args.recipient).map(esc).join('<br>')}</p><p class="zt-letter-date">${contact(args.contact)}${esc([args.place, args.date || new Date().toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Berlin' })].filter(Boolean).join(', '))}</p><p><strong>${esc(args.subject)}</strong>${args.reference ? `<br>${lines(args.reference).map(esc).join('<br>')}` : ''}</p><p>${esc(args.salutation || 'Sehr geehrte Damen und Herren,')}</p>${para}<p>${esc(args.closing || 'Mit freundlichen Grüßen')}</p><p>${lines(args.signature || lines(args.sender)[0]).map(esc).join('<br>')}</p>${lines(args.enclosures).length ? `<p>Anlagen: ${lines(args.enclosures).map(esc).join(', ')}</p>` : ''}</div><p class="zt-card-hint">Google Doc im Briefaufbau nach DIN 5008${args.pdf ? ', dazu ein PDF' : ''}.</p>`;
  }

  const KIND = { 'id-card': 'Karten in Originalgröße auf A4', document: 'je Blatt eine A4-Seite', photo: 'ganze Fotos auf A4' };
  const size = (n) => (n >= 1048576 ? `${(n / 1048576).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  function photos(card) {
    const a = card.args || {}; const url = (f) => `${window.APP_BASE}/api/cards/${encodeURIComponent(card.id)}/files/${encodeURIComponent(f.id)}`;
    const files = card.files || []; const pdf = files.find((f) => f.mime === 'application/pdf');
    const thumbs = files.filter((f) => f.mime === 'image/jpeg').map((f) => `<img class="zt-photo-thumb" src="${esc(url(f))}" alt="${esc(f.name)}" loading="lazy">`).join('');
    return `<p class="zt-office-name">${esc(a.name || 'Fotos.pdf')}</p>${thumbs ? `<div class="zt-photo-thumbs">${thumbs}</div>` : ''}<p class="zt-card-hint">${esc([`${a.pages} ${a.pages === 1 ? 'Seite' : 'Seiten'}`, KIND[a.kind], a.size ? size(a.size) : ''].filter(Boolean).join(' · '))}${pdf ? ` · <a href="${esc(url(pdf))}" target="_blank" rel="noopener">PDF ansehen</a>` : ''}</p>`;
  }

  const money = (n) => (typeof n === 'number' ? `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €` : '–');
  function post(card) {
    const a = card.args || {}; const pdf = (card.files || []).find((f) => f.mime === 'application/pdf');
    const rows = [['Empfänger', a.address], ['Datei', a.file], ['Versand', `${a.shipping}${a.dispatchDate ? `, ab ${a.dispatchDate.split('-').reverse().join('.')}` : ''}`], ['Druck', `${a.pages} ${a.pages === 1 ? 'Seite' : 'Seiten'}, ${a.color ? 'Farbe' : 'Schwarz-Weiß'}, ${a.duplex ? 'beidseitig' : 'einseitig'}`], ['Preis', `${money(a.price)} inkl. Porto und MwSt.`], ['Guthaben', money(a.balance)]];
    return `<dl class="zt-args">${rows.map(([k, v]) => `<div class="zt-arg"><dt>${esc(k)}</dt><dd>${esc(v ?? '–')}</dd></div>`).join('')}</dl><p class="zt-card-hint">Die Anschrift hat LetterXpress im Adressfeld gelesen. Gedruckt, kuvertiert und eingeliefert wird erst nach „Per Post senden“; danach 15 Minuten stornierbar.${pdf ? ` <a href="${esc(`${window.APP_BASE}/api/cards/${encodeURIComponent(card.id)}/files/${encodeURIComponent(pdf.id)}`)}" target="_blank" rel="noopener">Brief ansehen</a>` : ''}</p>`;
  }

  /** HTML for the card body, or null for other tools. */
  function preview(card) {
    if (card.tool === 'zottel_post_letter') return post(card);
    if (card.tool === 'zottel_submit_form') return ZottelForm.preview(card);
    if (card.tool === 'zottel_photos_pdf') return photos(card);
    if (/_sheets_createTable$/.test(card.tool)) return table(card.args || {});
    if (/_docs_createLetter$/.test(card.tool)) return letter(card.args || {});
    return null;
  }
  return { preview };
})();
