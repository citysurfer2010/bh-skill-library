'use strict';
/**
 * "Rechnungen erkennen" on "Mein Zottel" (21.12.2026): on/off, Drive inbox folder, last run, "Jetzt prüfen".
 * The found invoices become payment orders with a QR code in Finanzen → Zahlungen.
 */
window.ZottelInvoices = (() => {
  const api = (...a) => ZottelChat.api(...a);
  const esc = (s) => AppShell.esc(s);
  const when = (iso) => (iso ? new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
  const WORDS = { created: ['neue Rechnung', 'neue Rechnungen'], duplicate: ['schon vorhanden', 'schon vorhanden'], not_invoice: ['keine Rechnung', 'keine Rechnungen'],
    already_paid: ['schon bezahlt oder abgebucht', 'schon bezahlt oder abgebucht'], unreadable: ['Datei nicht lesbar (etwa HEIC), bitte in Finanzen hochladen', 'Dateien nicht lesbar (etwa HEIC), bitte in Finanzen hochladen'], error: ['Fehler', 'Fehler'], check: ['Rechnung bitte prüfen', 'Rechnungen bitte prüfen'] };
  function resultText(r) {
    if (!r) return '';
    const parts = Object.keys(WORDS).filter((k) => r[k]).map((k) => `${r[k]} ${WORDS[k][r[k] === 1 ? 0 : 1]}`);
    return `${parts.length ? parts.join(', ') : 'Nichts Neues'}${r.problem ? `. Problem: ${r.problem}` : ''}`;
  }

  function html(s) {
    const folder = s.folderId
      ? `<a href="https://drive.google.com/drive/folders/${esc(s.folderId)}" target="_blank" rel="noopener noreferrer">${esc(s.folderName)}</a>`
      : 'Kein Ordner';
    const folderSub = s.folderId ? `Erledigte Dateien wandern nach „${esc(s.folders.done)}“ oder „${esc(s.folders.skip)}“.` : 'Füge den Link eines Drive-Ordners ein: Was dort landet, wird gelesen.';
    const intro = s.active ? 'Zottel schaut alle 30 Minuten zwischen 7 und 22 Uhr' : 'Ist aus. Eingeschaltet schaut Zottel alle 30 Minuten zwischen 7 und 22 Uhr';
    const last = s.lastRun ? `Zuletzt ${esc(when(s.lastRun))} · ${esc(resultText(s.lastResult))}` : 'Noch nicht gelaufen';
    return `<h2>Rechnungen erkennen</h2>
      <p class="zt-muted">${intro} in deinen Posteingang${s.folderId ? ' und in deinen Rechnungsordner' : ''}. Was er als Rechnung erkennt, landet als Zahlungsauftrag mit QR-Code in <a href="${esc(s.financeUrl)}">Finanzen → Zahlungen</a>. Für die Rechnungen ändert er an deinen Mails nichts.</p>
      <ul class="zt-facts">
        <li class="${s.active ? '' : 'zt-fact--off'}"><div class="zt-fact"><span>${s.active ? '<span class="zt-pill zt-pill--on">An</span>' : '<span class="zt-pill zt-pill--off">Aus</span>'} Posteingang</span><span class="zt-muted">${last}</span></div>
          <div class="zt-fact-actions">${s.active ? '<button type="button" class="bh-btn bh-btn-sm bh-btn-primary" data-inv-run>Jetzt prüfen</button>' : ''}<button type="button" class="bh-btn bh-btn-sm${s.active ? '' : ' bh-btn-primary'}" data-inv-active="${s.active ? '0' : '1'}">${s.active ? 'Ausschalten' : 'Einschalten'}</button></div></li>
        <li class="zt-inv-folder"><div class="zt-fact"><span>Rechnungsordner in Drive: ${folder}</span><span class="zt-muted">${folderSub}</span></div>
          <form class="zt-inv-form zt-fact-actions" data-inv-form><input id="zt-inv-folder" class="bh-input" aria-label="Link des Drive-Ordners" placeholder="https://drive.google.com/drive/folders/…" autocomplete="off">
          <button type="submit" class="bh-btn bh-btn-sm${s.folderId ? '' : ' bh-btn-primary'}">${s.folderId ? 'Ändern' : 'Übernehmen'}</button>${s.folderId ? '<button type="button" class="bh-btn bh-btn-sm zt-del" data-inv-clear>Entfernen</button>' : ''}</form></li>
      ${s.check.map((url) => `<li><div class="zt-fact"><span>Rechnung bitte prüfen</span><span class="zt-muted">Die Übergabe an die Finanzen wurde unterbrochen. Sieh dort nach, ob der Auftrag angelegt ist.</span></div><div class="zt-fact-actions"><a class="bh-btn bh-btn-sm" href="${esc(url)}" target="_blank" rel="noopener noreferrer">In Gmail öffnen</a></div></li>`).join('')}
      </ul><p class="zt-inv-msg" role="status" aria-live="polite"></p>`;
  }

  async function mount(el, docs) {
    if (!el) return;
    const msg = (t) => { const m = el.querySelector('.zt-inv-msg'); if (m) m.textContent = t; };
    const draw = (s) => {
      el.innerHTML = html(s);
      ZottelMailDocs.draw(docs, s);
      el.querySelector('[data-inv-active]').addEventListener('click', (e) => put({ active: e.currentTarget.dataset.invActive === '1' }));
      el.querySelector('[data-inv-clear]')?.addEventListener('click', () => put({ folder: '' }));
      el.querySelector('[data-inv-form]').addEventListener('submit', (e) => { e.preventDefault(); const input = el.querySelector('#zt-inv-folder'); const v = input.value.trim(); if (v) put({ folder: v }); else { msg('Füge zuerst den Link eines Drive-Ordners ein.'); input.focus(); } });
      el.querySelector('[data-inv-run]')?.addEventListener('click', async (e) => {
        e.currentTarget.disabled = true; e.currentTarget.textContent = 'Prüft …'; el.querySelector('[data-inv-active]').disabled = true; msg('Zottel schaut nach Rechnungen, das dauert etwa eine Minute.');
        try { const s2 = await api('POST', '/invoices/run'); draw(s2); msg(resultText(s2.result)); } catch (x) { draw(await api('GET', '/invoices')); msg(`Das hat nicht geklappt: ${x.message}`); }
      });
    };
    async function put(body) {
      msg('Speichert …');
      try { draw(await api('PUT', '/invoices', body)); msg('Gespeichert'); } catch (x) { msg(`Das hat nicht geklappt: ${x.message}`); }
    }
    try { draw(await api('GET', '/invoices')); } catch {
      el.innerHTML = '<h2>Rechnungen erkennen</h2><p class="zt-muted">Konnte nicht geladen werden.</p><div><button type="button" class="bh-btn bh-btn-sm" data-inv-retry>Erneut versuchen</button></div>';
      el.querySelector('[data-inv-retry]').addEventListener('click', () => mount(el, docs));
    }
  }

  return { mount, resultText };
})();
