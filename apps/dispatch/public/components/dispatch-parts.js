'use strict';
/** The blocks on the right of one shipment. */
window.DispatchParts = (() => {
  const { esc, euro, amount, dayTime, ways } = DispatchUI;
  const block = (title, html) => `<div class="vs-block"><h2>${title}</h2>${html}</div>`;
  const field = (name, label, value, locked, type = 'text') => `<label class="bh-field"><span class="bh-label">${label}</span><input class="bh-input" type="${type}" name="${name}" value="${esc(value)}"${locked ? ' readonly' : ''}></label>`;
  const off = (s) => s.status === 'Verworfen' || s.running;

  function recipients(s) {
    const rows = s.recipients.map((r, i) => `<div class="vs-person">${field(`name-${i}`, 'Name', r.name, s.locked)}${field(`email-${i}`, 'E-Mail', r.email, s.locked, 'email')}
      ${field(`street-${i}`, 'Straße und Hausnummer', r.street, s.locked)}<div class="vs-two">${field(`zip-${i}`, 'PLZ', r.zip, s.locked)}${field(`city-${i}`, 'Ort', r.city, s.locked)}</div></div>`).join('');
    return block('Empfänger', s.recipients.length ? `${rows}${s.locked || off(s) ? '' : '<button type="button" class="bh-btn" data-save-people>Empfänger speichern</button>'}` : '<p class="vs-bad">Kein Empfänger.</p>');
  }

  const waysBlock = (s) => block('Wege', `${ways(s)}${s.post_on ? '<div class="vs-select" data-registered></div>' : ''}${s.reason ? `<p class="vs-note">${esc(s.reason)}</p>` : ''}${s.blockers.length ? `<p class="vs-bad">${esc(s.blockers.join(' · '))}</p>` : ''}`);

  // body_html is what the server renders for sending, escaped there; a plain text goes out as typed
  const hintFor = (s) => (s.body_format === 'markup' ? 'Text (**fett**, „- “ für Listen; die Signatur kommt automatisch)' : 'Text (die Signatur kommt automatisch)');
  /** The message as the recipient reads it comes first and large; its fields are opened to change them. A letter alone has no message. */
  function mail(s) {
    const edit = `${field('subject', 'Betreff', s.subject, s.locked)}<label class="bh-field"><span class="bh-label">${hintFor(s)}</span><textarea name="body" rows="12"${s.locked ? ' readonly' : ''}>${esc(s.body)}</textarea></label>
      ${s.locked || off(s) ? '' : '<button type="button" class="bh-btn" data-save-mail>Text speichern</button>'}`;
    const fold = (title, html) => `<details class="vs-fold" data-fold="mail"><summary>${title}</summary><div class="vs-fold-body">${html}</div></details>`;
    if (!s.email_on) return block('Nachricht', `<p>Diese Sendung geht nur per Post. Der Brief selbst ist der Text.</p>${fold('E-Mail-Text ansehen', edit)}`);
    return block('Nachricht', `<p class="vs-subject">${esc(s.subject)}</p>${s.body_html ? `<div class="vs-mailhtml" data-mail-preview>${s.body_html}</div>` : `<div class="vs-mailhtml is-plain" data-mail-preview>${esc(s.body)}</div>`}
      ${fold(s.locked ? 'Text im Einzelnen' : 'Betreff und Text ändern', edit)}`);
  }

  function address(s) {
    if (!s.post_on) return '';
    const r = s.recipients.find((x) => x.street && x.zip && x.city);
    const expected = r ? [r.name, r.street, `${r.zip} ${r.city}`].map(esc).join('<br>') : 'Anschrift fehlt';
    const read = s.check ? esc(s.check.read).replace(/\n|, /g, '<br>') : 'Noch nicht geprüft';
    return block('Anschrift im Brief', `<div class="vs-two"><div><div class="bh-label-micro">Erwartet</div><p>${expected}</p></div><div><div class="bh-label-micro">Im Fenster gelesen</div><p>${read || 'nichts'}</p></div></div>
      ${s.check ? `<p class="${s.check.ok ? 'vs-ok' : 'vs-bad'}" role="status">${s.check.ok ? 'Passt.' : `Gesperrt: ${esc(s.check.problem)}.`}</p>` : ''}${s.sent_ways.post || off(s) ? '' : '<button type="button" class="bh-btn" data-check>Prüfen</button>'}`);
  }

  function costs(s, quote) {
    const q = quote?.items.find((x) => x.number === s.number);
    const porto = !s.post_on ? 'kein Brief' : !q ? '…' : q.postage_cents === null ? 'nicht abrufbar' : q.letter ? euro(q.postage_cents) : 'schon gesendet';
    const balance = !quote ? '…' : quote.balance_cents === null ? 'nicht abrufbar' : euro(quote.balance_cents);
    return block('Kosten', `<dl class="vs-dl"><dt>Betrag</dt><dd>${esc(amount(s.amount_cents) || '–')}</dd><dt>Porto</dt><dd>${esc(porto)}</dd><dt>Guthaben</dt><dd>${esc(balance)}</dd></dl>`);
  }

  function approve(s) {
    if (['Verworfen', 'Versendet', 'Zugestellt'].includes(s.status)) return '';
    const unclear = s.deliveries.some((d) => d.state === 'unklar');
    // a held letter with nothing failed beside it: there is nothing left to send
    const waiting = s.deliveries.some((d) => d.state === 'angehalten') && !s.deliveries.some((d) => d.state === 'fehlgeschlagen');
    const blocked = s.blockers.length && !s.locked;
    return `<div class="vs-block vs-approve"><p class="vs-note" data-unsaved hidden>Erst speichern</p>${unclear ? '<p class="vs-note">Erst den unklaren Versand klären</p>' : ''}<button type="button" class="bh-btn bh-btn-primary" data-send-one${!blocked && !s.running && !unclear && !waiting ? '' : ' disabled'}>Versenden</button></div>`;
  }

  const button = (d, action, label) => `<button type="button" class="bh-btn bh-btn-sm" data-delivery="${action}" data-id="${d.id}">${label}</button>`;
  function actions(d) {
    if (d.state === 'unklar') {
      const said = d.lookup === 'similar' ? `<p class="vs-note">Nur eine ähnliche E-Mail ohne Kennung gefunden (Empfänger und Betreff passen). Bitte im Postfach ansehen.</p>${button(d, 'similar', 'Ähnliche als gesendet werten')}` : `<p class="vs-note">Beim Anbieter nicht gefunden.</p>${button(d, 'confirm', 'Als gesendet bestätigen')}`;
      const next = !d.looked_at ? '' : d.lookup === 'found' || d.lookup === 'earlier' ? `<p class="vs-ok">${d.lookup === 'found' ? 'Beim Anbieter gefunden' : 'Ein früherer Versuch ist doch angekommen'}.</p>${button(d, 'confirm', 'Als gesendet bestätigen')}` : `${said}${Date.parse(d.retry_at) > Date.now() ? `<span class="vs-muted">Erneut senden ab ${esc(dayTime(d.retry_at))}</span>` : button(d, 'release', 'Erneut senden')}`;
      return `<div class="vs-actions">${button(d, 'lookup', 'Beim Anbieter nachsehen')}${next}</div>`;
    }
    if (d.state === 'angehalten') return `<div class="vs-actions"><button type="button" class="bh-btn bh-btn-sm bh-btn-danger" data-delivery="cancel" data-id="${d.id}">Stornieren</button></div>`;
    return d.cancel_until && Date.parse(d.cancel_until) > Date.now() ? `<div class="vs-actions"><button type="button" class="bh-btn bh-btn-sm bh-btn-danger" data-delivery="cancel" data-id="${d.id}" data-until="${esc(d.cancel_until)}">Stornieren</button></div>` : '';
  }

  function deliveries(s) {
    if (!s.deliveries.length) return '';
    return block('Versand', s.deliveries.map((d) => `<div class="vs-delivery"><div><strong>${d.channel === 'email' ? 'E-Mail' : 'Brief'}</strong> an ${esc(d.to_name)} <span class="vs-badge ${['unklar', 'fehlgeschlagen', 'angehalten'].includes(d.state) ? 'is-bad' : d.state === 'gesendet' || d.state === 'zugestellt' ? 'is-ok' : ''}">${esc(d.state === 'angehalten' ? 'Angehalten beim Anbieter' : d.state.charAt(0).toUpperCase() + d.state.slice(1))}</span></div>
      <div class="vs-muted">${esc([d.to_address, d.sent_at && `${d.state === 'angehalten' ? 'Übergeben' : 'Gesendet'} ${dayTime(d.sent_at)}`, d.delivered_at && `Zugestellt ${dayTime(d.delivered_at)}`, d.tracking && `Sendungsnummer ${d.tracking}`, d.channel === 'post' && d.price_cents != null && euro(d.price_cents)].filter(Boolean).join(' · '))}</div>
      ${d.error ? `<div class="vs-bad">${esc(d.error)}</div>` : ''}${actions(d)}</div>`).join(''));
  }

  function after(s) {
    const parts = [];
    if (s.archive_state === 'open') parts.push(`<p class="vs-bad">Archivierung offen${s.archive_error ? `: ${esc(s.archive_error)}` : ''}</p><button type="button" class="bh-btn bh-btn-sm" data-archive>Jetzt archivieren</button>`);
    if (s.archive_state === 'done') parts.push(`<p>Im DMS: ${[...s.attachments.map((a) => a.document_ref), s.proof_ref].filter(Boolean).map((r) => `<a href="/dms/d/${esc(r)}">${esc(r)}</a>`).join(', ')}</p>`);
    if (s.case_ref) parts.push(`<p><a href="/cases/c/${esc(s.case_ref)}">Vorgang ${esc(s.case_ref)}</a> <span data-case></span></p>`);
    return parts.length ? block('Ablage und Vorgang', parts.join('')) : '';
  }

  const reviewedBy = (s) => (s.reviewed ? `<p class="vs-muted">Geprüft von ${esc(s.reviewed.by)}, ${esc(dayTime(s.reviewed.at))}</p>` : '');
  const discard = (s) => (s.locked || off(s) ? '' : '<button type="button" class="bh-btn bh-btn-danger" data-discard>Verwerfen</button>');
  const history = (s) => block('Verlauf', `${reviewedBy(s)}<ul class="vs-history">${[...s.events].reverse().map((e) => `<li><span class="vs-muted">${esc(dayTime(e.at))} · ${esc(e.actor)}</span><br>${esc(e.text)}</li>`).join('')}</ul>${discard(s)}`);

  return { recipients, ways: waysBlock, mail, address, costs, approve, deliveries, after, history };
})();
