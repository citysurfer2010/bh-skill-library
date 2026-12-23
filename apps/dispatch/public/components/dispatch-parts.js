'use strict';
/** The blocks on the right of one shipment. */
window.DispatchParts = (() => {
  const { trackLink, esc, euro, dayTime } = DispatchUI;
  const block = (title, html) => `<div class="vs-block"><h2>${title}</h2>${html}</div>`;
  const field = (name, label, value, locked, type = 'text') => `<label class="bh-field"><span class="bh-label">${label}</span><input class="bh-input" type="${type}" name="${name}" value="${esc(value)}"${locked ? ' readonly' : ''}></label>`;
  const off = (s) => s.status === 'Verworfen' || s.running;

  /** To whom it goes, to read first; the fields open to change them. What the window of the letter shows is checked without a click. */
  function recipients(s) {
    if (!s.recipients.length) return block('Empfänger', '<p class="vs-bad">Kein Empfänger.</p>');
    const read = s.recipients.map((r) => `<address class="vs-address">${[r.name, r.street, `${r.zip} ${r.city}`.trim(), r.email].filter(Boolean).map(esc).join('<br>')}</address><div data-contact></div>`).join('');
    const rows = s.recipients.map((r, i) => `<div class="vs-person">${field(`name-${i}`, 'Name', r.name, s.locked)}${field(`email-${i}`, 'E-Mail', r.email, s.locked, 'email')}
      ${field(`street-${i}`, 'Straße und Hausnummer', r.street, s.locked)}<div class="vs-two">${field(`zip-${i}`, 'PLZ', r.zip, s.locked)}${field(`city-${i}`, 'Ort', r.city, s.locked)}</div></div>`).join('');
    const note = s.post_on ? '<p class="vs-muted">Der Brief selbst ändert sich dadurch nicht: Er geht an die Anschrift, die im PDF steht.</p>' : '';
    const edit = s.locked || off(s) ? '' : `<details class="vs-fold" data-fold="people"><summary>Empfänger ändern</summary><div class="vs-fold-body">${note}${rows}<button type="button" class="bh-btn" data-save-people>Empfänger speichern</button></div></details>`;
    return block('Empfänger', `${read}<div data-letter-check role="status">${letterCheck(s)}</div>${edit}`);
  }

  /** The address LetterXpress reads in the window of the PDF against the recipient. error: the check itself did not work. */
  function letterCheck(s, error = '') {
    if (!s.post_on || s.sent_ways.post || off(s)) return '';
    if (!s.attachments.length) return '';
    if (error) return `<p class="vs-bad">Anschrift im Brief nicht geprüft: ${esc(error)}</p><button type="button" class="bh-btn bh-btn-sm" data-check>Erneut prüfen</button>`;
    if (!s.check) return `<p class="vs-muted">${DispatchCheck.possible(s) ? 'Anschrift im Brief wird geprüft …' : 'Für den Brief fehlt die Anschrift.'}</p>`;
    if (s.check.ok) return `<p class="vs-ok">Anschrift im Brief stimmt${s.registered === 'none' ? '' : ', der Code für das Einschreiben passt ins Fenster'}.</p>`;
    return `<p class="vs-bad">Brief gesperrt: ${esc(s.check.problem)}.</p><p>Im Fenster gelesen: ${esc(s.check.read || 'nichts').replace(/\n/g, ', ')}</p>${s.renew_url ? `<a class="bh-btn" href="${esc(s.renew_url)}">Neue Brieffassung erstellen</a>` : ''}`;
  }

  const row = (way, label, on, fixed, sub) => `<div class="vs-setting"><div><div class="vs-setting-name">${label}</div><div class="vs-muted">${esc(sub)}</div></div><button type="button" class="vs-switch" data-way="${way}" aria-label="${label}" aria-pressed="${on}"${fixed ? ' disabled' : ''}></button></div>`;
  const choice = (name, label, value, options, fixed) => `<fieldset class="vs-choice"${fixed ? ' disabled' : ''}><legend class="bh-label">${label}</legend><div class="vs-seg">${options.map(([v, text]) => `<label><input type="radio" name="${name}" data-print="${name}" value="${v}"${String(value) === v ? ' checked' : ''}><span>${text}</span></label>`).join('')}</div></fieldset>`;

  /** How it goes out and what that costs, in one place: e-mail, post, kind of letter, print, postage. */
  function settings(s, quote) {
    const fixed = off(s); const post = fixed || s.sent_ways.post;
    const mails = s.recipients.map((r) => r.email).filter(Boolean);
    const sheets = s.duplex ? Math.ceil(s.pages / 2) : s.pages;
    const letter = !s.post_on ? '' : `<div class="vs-letter"><div class="bh-field"><span class="bh-label">Versandart</span><div data-registered></div></div>
      ${choice('color', 'Druck', s.color, [['false', 'Schwarz-Weiß'], ['true', 'Farbe']], post)}
      ${s.pages > 1 ? choice('duplex', 'Papier', s.duplex, [['false', 'Einseitig'], ['true', 'Beidseitig']], post) : ''}
      ${postage(s, quote, sheets)}</div>`;
    const reason = s.reason && !s.manual ? `<p class="vs-muted">Vorausgewählt: ${esc(s.reason)}</p>` : '';
    return block('Versandeinstellungen', `${row('email', 'E-Mail', s.email_on && mails.length > 0, fixed || !mails.length || s.sent_ways.email, mails.join(', ') || 'Keine E-Mail-Adresse hinterlegt')}
      ${row('post', 'Post', s.post_on, post, 'Druck und Versand über LetterXpress')}${letter}${reason}${s.blockers.length ? `<p class="vs-bad">${esc(s.blockers.join(' · '))}</p>` : ''}`);
  }

  function postage(s, quote, sheets) {
    const q = quote?.items.find((x) => x.number === s.number);
    const cost = q?.letter ? q.postage_cents : null;
    const porto = !q ? '…' : q.postage_cents === null ? 'Nicht abrufbar' : q.letter ? euro(cost) : s.sent_ways.post ? 'Schon gesendet' : '–';
    return `<section class="vs-costs" aria-label="Kosten"><h3>Kosten dieses Briefs</h3>
      <dl class="vs-dl"><dt>Umfang</dt><dd>${s.pages} ${s.pages === 1 ? 'Seite' : 'Seiten'} auf ${sheets} Blatt</dd><dt>Porto und Druck</dt><dd data-postage>${esc(porto)}</dd></dl>${prepaid(quote, cost)}</section>`;
  }

  /** LetterXpress is paid in advance: what this letter takes from the account and what is left there (nothing to do with the tenant's credit). */
  function prepaid(quote, cost) {
    if (!quote || quote.balance_cents === null || cost === null) return '';
    const left = quote.balance_cents - cost;
    if (left < 0) return `<p class="vs-bad">Auf deinem Konto bei LetterXpress sind nur ${esc(euro(quote.balance_cents))}. Bitte mindestens ${esc(euro(-left))} aufladen.</p>`;
    return `<p class="vs-muted">Wird von deinem Prepaid-Konto bei LetterXpress abgebucht. Dort sind ${esc(euro(quote.balance_cents))} aufgeladen, nach diesem Brief noch ${esc(euro(left))}.</p>`;
  }

  // body_html is what the server renders for sending, escaped there; a plain text goes out as typed
  const hintFor = (s) => (s.body_format === 'markup' ? 'Text (**fett**, „- “ für Listen; die Signatur kommt automatisch)' : 'Text (die Signatur kommt automatisch)');
  /** The message as the recipient reads it comes first and large; its fields are opened to change them. A letter alone has no message. */
  function mail(s) {
    if (!s.email_on) return '';
    const edit = `${field('subject', 'Betreff', s.subject, s.locked)}<label class="bh-field"><span class="bh-label">${hintFor(s)}</span><textarea name="body" rows="12"${s.locked ? ' readonly' : ''}>${esc(s.body)}</textarea></label>
      ${s.locked || off(s) ? '' : '<button type="button" class="bh-btn" data-save-mail>Text speichern</button>'}`;
    const fold = (title, html) => `<details class="vs-fold" data-fold="mail"><summary>${title}</summary><div class="vs-fold-body">${html}</div></details>`;
    return block('E-Mail', `<p class="vs-subject">${esc(s.subject)}</p>${s.body_html ? `<div class="vs-mailhtml" data-mail-preview>${s.body_html}</div>` : `<div class="vs-mailhtml is-plain" data-mail-preview>${esc(s.body)}</div>`}
      ${fold(s.locked ? 'Text im Einzelnen' : 'Betreff und Text ändern', edit)}`);
  }

  function approve(s) {
    if (['Verworfen', 'Versendet', 'Zugestellt'].includes(s.status)) return '';
    const unclear = s.deliveries.some((d) => d.state === 'unklar');
    // a held letter with nothing failed beside it: there is nothing left to send
    const waiting = s.deliveries.some((d) => d.state === 'angehalten') && !s.deliveries.some((d) => d.state === 'fehlgeschlagen');
    const blocked = s.blockers.length && !s.locked;
    return `<div class="vs-block vs-approve">${s.locked || off(s) ? '' : '<button type="button" class="bh-btn vs-discard" data-discard>Sendung verwerfen</button>'}<p class="vs-note" data-unsaved hidden>Erst speichern</p>${unclear ? '<p class="vs-note">Erst den unklaren Versand klären</p>' : ''}<button type="button" class="bh-btn bh-btn-primary" data-send-one${!blocked && !s.running && !unclear && !waiting ? '' : ' disabled'}>Versenden</button></div>`;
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

  /** Number and link of a letter; a registered one without a number yet says that it is still to come. */
  function follow(d) {
    if (d.channel !== 'post' || !['gesendet', 'zugestellt'].includes(d.state)) return '';
    if (d.tracking) return `<div>Sendungsnummer: ${trackLink(d.tracking, d.tracking_url)}</div>`;
    return `<div class="vs-muted">${d.registered === 'none' ? 'Normaler Brief: Ohne Sendungsnummer' : 'Sendungsnummer: Noch nicht vom Anbieter gemeldet, erscheint automatisch'}</div>`;
  }

  function deliveries(s) {
    if (!s.deliveries.length) return '';
    return block('Versand', s.deliveries.map((d) => `<div class="vs-delivery"><div><strong>${d.channel === 'email' ? 'E-Mail' : 'Brief'}</strong> an ${esc(d.to_name)} <span class="vs-badge ${['unklar', 'fehlgeschlagen', 'angehalten'].includes(d.state) ? 'is-bad' : d.state === 'gesendet' || d.state === 'zugestellt' ? 'is-ok' : ''}">${esc(d.state === 'angehalten' ? 'Angehalten beim Anbieter' : d.state.charAt(0).toUpperCase() + d.state.slice(1))}</span></div>
      <div class="vs-muted">${esc([d.to_address, d.sent_at && `${d.state === 'angehalten' ? 'Übergeben' : 'Gesendet'} ${dayTime(d.sent_at)}`, d.delivered_at && `Zugestellt ${dayTime(d.delivered_at)}`, d.channel === 'post' && d.price_cents != null && euro(d.price_cents)].filter(Boolean).join(' · '))}</div>
      ${follow(d)}${d.error ? `<div class="vs-bad">${esc(d.error)}</div>` : ''}${actions(d)}</div>`).join(''));
  }

  /** What happened, newest first; only the last entry shows until it is opened. */
  function history(s) {
    const text = (e) => esc(e.text.replace(' (Werkzeug)', ', aus einer anderen App'));
    const entry = (e) => `<li><div>${text(e)}</div><div class="vs-muted">${esc(e.who)} · ${esc(dayTime(e.at))}</div></li>`;
    const [last, ...older] = [...s.events].reverse();
    if (!last) return '';
    const checked = s.reviewed ? `<li><div>Freigegeben zum Versand</div><div class="vs-muted">${esc(s.reviewed.by)} · ${esc(dayTime(s.reviewed.at))}</div></li>` : '';
    const more = older.length || checked ? `<details class="vs-fold" data-fold="history"><summary>Ganzen Verlauf zeigen</summary><ul class="vs-history">${checked}${older.map(entry).join('')}</ul></details>` : '';
    return block('Verlauf', `<ul class="vs-history">${entry(last)}</ul>${more}`);
  }

  return { recipients, settings, mail, letterCheck, approve, deliveries, history };
})();
