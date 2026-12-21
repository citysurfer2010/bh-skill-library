'use strict';
/**
 * A hidden secret with "Anzeigen" and "Kopieren". The value is fetched only on a tap, never kept, and covered again
 * after 30 s. SecretField.html(label, field) · SecretField.bind(root, (field, copy) => Promise<value>)
 */
window.SecretField = (() => {
  const HIDE_MS = 30_000;
  const MASK = '••••••••';

  const html = (label, field) => `<div class="keys-secret" data-secret="${field}"><span class="bh-label">${label}</span>
    <output class="keys-secret-value" aria-live="polite">${MASK}</output>
    <div class="keys-secret-actions"><button type="button" class="bh-btn bh-btn-sm" data-show aria-pressed="false">Anzeigen</button>
    <button type="button" class="bh-btn bh-btn-sm" data-copy>Kopieren</button></div></div>`;

  async function copy(pending) {
    // Safari allows the clipboard only right after the tap, so the text is handed over as a promise.
    if (window.ClipboardItem && navigator.clipboard && navigator.clipboard.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': pending.then((v) => new Blob([v], { type: 'text/plain' })) })]);
    } else await navigator.clipboard.writeText(await pending);
  }

  function bind(root, fetchValue) {
    root.querySelectorAll('[data-secret]').forEach((box) => {
      const field = box.dataset.secret;
      const out = box.querySelector('output'); const show = box.querySelector('[data-show]');
      let timer = null;
      const cover = () => { clearTimeout(timer); out.textContent = MASK; show.textContent = 'Anzeigen'; show.setAttribute('aria-pressed', 'false'); };
      show.addEventListener('click', async () => {
        if (show.getAttribute('aria-pressed') === 'true') { cover(); return; }
        try {
          const value = await fetchValue(field, false);
          if (!out.isConnected) return;
          out.textContent = value || '(leer)'; show.textContent = 'Verdecken'; show.setAttribute('aria-pressed', 'true');
          clearTimeout(timer); timer = setTimeout(cover, HIDE_MS);
        } catch (e) { Toast.error(e.message); }
      });
      box.querySelector('[data-copy]').addEventListener('click', async () => {
        try { await copy(fetchValue(field, true)); Toast.success('Kopiert'); } catch (e) { Toast.error(e.status ? e.message : 'Kopieren hat nicht geklappt'); }
      });
    });
  }

  return { html, bind, HIDE_MS };
})();
