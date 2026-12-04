'use strict';
/** Attachments on a mail card: shown, removable and addable while the card is open. */
window.ZottelMailFiles = (() => {
  const esc = (s) => AppShell.esc(s);
  const MAX = 10 * 1024 * 1024;
  let onChange = () => {};
  const chip = (f, edit) => `<span class="zt-mail-file" data-key="${esc(f.key)}"><span>${esc(f.name)}${f.source ? ` <small>(${esc(f.source)})</small>` : ''}</span>${edit ? `<button type="button" data-unattach aria-label="${esc(f.name)} entfernen" title="Entfernen">×</button>` : ''}</span>`;

  /** list: [{ key, name, source }]. */
  function html(list, edit) {
    if (!edit) return list?.length ? `<p class="zt-sent-files">Anhang: ${list.map((f) => `<span>${esc(f.name)}</span>`).join('')}</p>` : '';
    return `<div class="zt-mail-files"><span class="zt-mail-files-label">Anhänge</span><div class="zt-mail-chips" data-chips>${(list || []).map((f) => chip(f, true)).join('')}</div><button type="button" class="zt-mail-more" data-attach-mail>Datei anhängen</button><input type="file" data-mail-file multiple hidden></div>`;
  }
  const keys = (s) => JSON.stringify([...s.querySelectorAll('[data-chips] [data-key]')].map((c) => c.dataset.key).filter((k) => !k.startsWith('up:')));
  const busy = (s) => !!s.querySelector('[data-chips] [data-key^="up:"]');

  async function upload(s, file) {
    const box = s.querySelector('[data-chips]'); const temp = `up:${Math.random()}`;
    box.insertAdjacentHTML('beforeend', chip({ key: temp, name: file.name, source: 'wird hochgeladen …' }, false));
    const el = box.lastElementChild;
    try {
      if (file.size > MAX) throw new Error(`„${file.name}“ ist größer als 10 MB`);
      const r = await fetch(`${window.APP_BASE}/api/cards/${s.dataset.cardId}/files?name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: file });
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new Error(data?.error || 'Das Hochladen hat nicht geklappt');
      el.outerHTML = chip({ key: `f:${data.id}`, name: data.name, source: 'neu' }, true);
    } catch (e) { el.remove(); onChange(s, e.message); return; }
    onChange(s);
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('button'); const s = b?.closest('.zt-mail--edit'); if (!s) return;
    if (b.dataset.attachMail !== undefined) s.querySelector('[data-mail-file]').click();
    if (b.dataset.unattach !== undefined) { b.closest('[data-key]').remove(); onChange(s); }
  });
  document.addEventListener('change', (e) => {
    if (!e.target.matches?.('[data-mail-file]')) return;
    const s = e.target.closest('.zt-mail--edit'); [...e.target.files].forEach((f) => upload(s, f)); e.target.value = '';
  });

  return { html, keys, busy, set onChange(fn) { onChange = fn; } };
})();
