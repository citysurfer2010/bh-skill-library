'use strict';
/** Card body of "Zottel möchte dieses Formular absenden": screenshot of the filled form, the page and the values. */
window.ZottelForm = (() => {
  const esc = (s) => AppShell.esc(s);
  const fileUrl = (card, f) => `${window.APP_BASE}/api/cards/${encodeURIComponent(card.id)}/files/${encodeURIComponent(f.id)}`;

  function preview(card) {
    const a = card.args || {}; const shot = (card.files || []).find((f) => f.mime === 'image/png');
    const fields = Array.isArray(a.fields) ? a.fields : [];
    const rows = fields.map((f) => `<div class="zt-arg"><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`).join('');
    const image = shot ? `<a class="zt-form-shot" href="${esc(fileUrl(card, shot))}" target="_blank" rel="noopener"><img src="${esc(fileUrl(card, shot))}" alt="Bildschirmfoto des ausgefüllten Formulars" loading="lazy"></a>` : '';
    const where = `<div class="zt-arg"><dt>Seite</dt><dd>${esc(a.page || '')}</dd></div><div class="zt-arg"><dt>Adresse</dt><dd>${esc(a.address || '')}</dd></div><div class="zt-arg"><dt>Knopf</dt><dd>${esc(a.button || '')}</dd></div>`;
    return `${image}<dl class="zt-args">${where}</dl><p class="zt-office-name">Ausgefüllte Werte</p><dl class="zt-args">${rows || '<div class="zt-arg"><dd>Keine Werte eingetragen</dd></div>'}</dl><p class="zt-card-hint">Abgeschickt wird erst nach „Absenden“. Zottel gibt nie Passwörter ein und drückt keine Bestell- oder Zahlungsknöpfe von allein.</p>`;
  }
  return { preview };
})();
