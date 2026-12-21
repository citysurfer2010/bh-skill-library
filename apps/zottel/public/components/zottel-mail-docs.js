/**
 * "Dokumente aus E-Mails" on "Mein Zottel" (21.12.2026): what went into the DMS, what waits for a check and what was left
 * out, each with subject, reason and the way to the mail; the three Gmail labels explained.
 */
window.ZottelMailDocs = (() => {
  const esc = (s) => AppShell.esc(s);
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const GROUPS = [['review', 'Zu prüfen', 'idea'], ['open', 'In Arbeit', 'idea'], ['filed', 'Abgelegt', 'on'], ['skipped', 'Nicht übernommen', 'off']];

  const mailItem = (m, label, tone) => `<li><div class="zt-fact"><span><span class="zt-pill zt-pill--${tone}">${label}</span> ${esc(m.subject)}</span>${m.reason ? `<span class="zt-muted">${esc(m.reason)}</span>` : ''}</div>
    <div class="zt-fact-actions">${m.file ? `<button type="button" class="bh-btn bh-btn-sm" data-file="${esc(m.id)}" aria-label="Doch ablegen: ${esc(m.subject)}">Doch ablegen</button>` : ''}<a class="bh-btn bh-btn-sm" href="${esc(m.url)}" target="_blank" rel="noopener noreferrer" aria-label="In Gmail öffnen: ${esc(m.subject)}">In Gmail öffnen</a></div></li>`;

  function html(s, draft) {
    const d = s.documents;
    const last = d.lastRun ? `Zuletzt geprüft ${esc(when(d.lastRun))}` : 'Noch nicht gelaufen';
    const counts = GROUPS.filter(([k]) => k !== 'open' || d[k].count).map(([k, label]) => `${d[k].count} ${label.toLowerCase()}`).join(', ');
    const items = GROUPS.flatMap(([k, label, tone]) => d[k].mails.map((m) => mailItem(m, label, tone))).join('');
    const more = GROUPS.some(([k]) => d[k].count > d[k].mails.length);
    return `<h2>Dokumente aus E-Mails</h2>
      <p class="zt-muted">${s.active ? 'Zottel prüft jede Mail mit Anhang und legt Aufhebenswertes ins DMS.' : 'Gehört zum Schalter oben: eingeschaltet legt Zottel Aufhebenswertes aus Mails mit Anhang ins DMS.'} In Gmail siehst du drei Labels:</p>
      <ul class="zt-muted"><li>„DMS/Abgelegt“: ist im DMS.</li><li>„DMS/Zu prüfen“: da fehlt noch dein Blick.</li><li>„DMS/Ablegen“: dein Auftrag, die ganze Mail samt Anhängen abzulegen.</li></ul>
      <p class="zt-muted">Sonst ändert sich an deinen Mails nichts. In der Konversationsansicht setzt Gmail ein Label an alle Mails der Konversation.</p>
      <p class="zt-muted">${last} · ${counts}${d.running ? ' · Zottel ist noch dabei' : ''}</p>
      ${d.problem ? `<p class="zt-note" role="alert">${esc(d.problem)}</p>` : ''}
      ${items ? `<ul class="zt-facts">${items}</ul>` : ''}
      ${more ? '<div><button type="button" class="bh-btn bh-btn-sm" data-more>Mehr anzeigen</button></div>' : ''}
      <form class="zt-senders" data-senders><label for="zt-senders">Immer ablegen von</label>
        <span class="zt-muted">Eine Adresse je Zeile, höchstens 20, zum Beispiel dein Scanner. Was von dort oder von dir selbst kommt, legt Zottel immer ab.</span>
        <textarea id="zt-senders" class="bh-input" rows="3" placeholder="scanner@beispiel.de" autocomplete="off" spellcheck="false">${esc(draft ?? d.alwaysFrom.join('\n'))}</textarea>
        <div><button type="submit" class="bh-btn bh-btn-sm">Speichern</button></div></form>
      <p class="zt-inv-msg" role="status" aria-live="polite"></p>`;
  }

  let draft = null; // addresses typed but not saved yet survive every redraw
  let shown = 0;
  function draw(el, s) {
    if (!el || !s.documents) return;
    el.innerHTML = html(s, draft);
    const msg = (t) => { const m = el.querySelector('.zt-inv-msg'); if (m) m.textContent = t; };
    const send = async (method, path, body, done, button) => {
      msg('Einen Moment …');
      if (button) button.disabled = true;
      try {
        let next = await ZottelChat.api(method, path, body);
        if (body?.alwaysFrom !== undefined) draft = null;
        if (shown && method !== 'GET') next = await ZottelChat.api('GET', `/invoices?show=${shown}`);
        draw(el, next); msg(done);
      } catch (x) { if (button) button.disabled = false; msg(`Das hat nicht geklappt: ${x.message}`); }
    };
    el.oninput = (e) => { if (e.target.id === 'zt-senders') draft = e.target.value; };
    el.onsubmit = (e) => { e.preventDefault(); return send('PUT', '/invoices', { alwaysFrom: el.querySelector('#zt-senders').value }, 'Gespeichert'); };
    el.onclick = (e) => {
      const file = e.target.closest('[data-file]');
      if (file) return send('POST', '/invoices/file', { id: file.dataset.file }, 'Zottel legt die Mail ab.', file);
      const more = e.target.closest('[data-more]');
      if (!more) return undefined;
      shown = s.documents.shown + 20;
      return send('GET', `/invoices?show=${shown}`, undefined, '', more);
    };
  }

  return { draw };
})();
