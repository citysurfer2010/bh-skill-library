'use strict';
/** Archived entries, to bring back: a finance key stays taken, so a second entry is not the way. */
window.PropArchive = (() => {
  // PropUI comes later in the bundle (files in alphabetical order): only used when the view is drawn
  const OBJECTS = { property: 'Liegenschaften', building: 'Gebäude', unit: 'Einheiten', agreement: 'Mietverhältnisse', deposit: 'Kautionen', meter: 'Zähler', contract: 'Verträge', bank_account: 'Konten' };

  const load = async () => Object.fromEntries(await Promise.all(Object.keys(OBJECTS).map(async (o) => [o, await PropApi.list(o, { archived: '1', limit: 200 })])));

  function view(host, data, reload) {
    const { esc } = PropUI;
    const r = PropRelated();
    const blocks = Object.entries(OBJECTS).filter(([o]) => data[o].items.length).map(([o, title]) => `<section class="pr-box"><h3>${title} <span class="pr-muted">${esc(data[o].shown)}</span></h3><ul class="pr-list">${data[o].items.map((x) => `<li>
      <span class="pr-row"><span class="pr-row-text"><span>${esc(x.title)}</span><span class="pr-muted">${esc(x.number)}</span></span></span>${r.button('Wiederherstellen', async () => {
    try { await PropApi.restore(o, x.number, x.version); Toast.show('Wiederhergestellt', 'success'); await reload(); } catch (e) { Toast.show(e.message, 'error'); }
  })}</li>`).join('')}</ul></section>`).join('');
    host.innerHTML = `<div class="pr-grid">${blocks || '<p class="pr-muted">Nichts archiviert.</p>'}</div>`;
    r.bind(host, reload);
  }

  return { load, view };
})();
