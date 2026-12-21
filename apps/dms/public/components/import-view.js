'use strict';
/**
 * Control page „Übernahme“ (21.12.2026): documents already filed elsewhere (e.g. Zottel's „Verarbeitet“) are read first and
 * only planned: new name, target folder. A person checks them, corrects in the panel if needed, then approves; only then
 * are the files renamed and moved. DmsImports.options({ base, esc, catText, reload }) → BHListPage options.
 */
window.DmsImports = (() => {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** Wait until the background run is done, with a toast at the end. */
  async function follow(reload) {
    let j;
    do { await sleep(2000); j = (await DmsApi.req('GET', '/api/imports')).job; } while (j?.running);
    if (!j) return;
    if (j.kind === 'scan') Toast.success(`${j.done - j.failed} von ${j.total} Dateien gelesen und geplant${j.failed ? `, ${j.failed} mit Fehler` : ''}`);
    else Toast.success(`${j.filed} abgelegt${j.review ? `, ${j.review} zu prüfen` : ''}${j.failed ? `, ${j.failed} mit Fehler` : ''}`);
    if (j.problem) Toast.error(j.problem);
    reload();
  }

  function scanDialog(reload) {
    BHModal.open({ title: 'Ordner einlesen', submitLabel: 'Einlesen',
      body: `<p>Jede Datei des Ordners wird gelesen und eingeordnet. Verschoben wird erst nach deiner Freigabe.</p>
        <div class="dm-field"><label class="bh-label" for="dm-import-folder">Drive-Ordner (Link oder ID)</label><input id="dm-import-folder" class="bh-input" autocomplete="off"></div>`,
      onSubmit: async (form) => {
        const root = form.closest('dialog') || form;
        const r = await DmsApi.req('POST', '/api/imports/scan', { folder: root.querySelector('#dm-import-folder').value });
        Toast.success(`${r.folder}: ${r.job.total} Dateien werden gelesen, das dauert etwa ${Math.max(1, Math.round(r.job.total * 15 / 60))} Minuten`);
        follow(reload);
      } });
  }

  function options({ base, catText, reload, job }) {
    if (job?.running) follow(reload); // opened while a run is going on
    const target = (r) => (r.plan_problem ? `<span class="dm-warn" title="${esc(r.plan_problem)}">${esc(r.plan_problem)}</span>` : `<span title="${esc(r.plan_path)}">${esc(r.plan_path)}</span>`);
    return {
      title: 'Übernahme', sub: job?.running ? `${job.kind === 'scan' ? 'Lesen' : 'Ablegen'} läuft: ${job.done} von ${job.total}`
        : 'Schon abgelegte Dokumente: erst geplant, dann nach deiner Freigabe umbenannt und verschoben. Angaben im Panel korrigieren ändert den Plan.',
      search: { placeholder: 'Titel, Absender, Datei …' }, countLabel: ['Dokument', 'Dokumente'],
      topActions: [{ label: 'Ordner einlesen', primary: true, onClick: () => scanDialog(reload) }],
      table: { storageKey: 'dms-imports', selectable: true, rowHref: (r) => `${base}/d/${r.number}?from=imports`,
        emptyMessage: 'Nichts wartet auf Freigabe. „Ordner einlesen“ holt schon abgelegte Dokumente.',
        columns: [{ key: 'title', label: 'Dokument', width: 260, render: (r) => `<strong>${esc(r.title || r.file_name)}</strong><div class="dm-sub">${esc([r.number, catText(r)].filter(Boolean).join(' · '))}</div>`
            + `<div class="dm-sub dm-phone dm-wrap">${esc(r.plan_name)}</div><div class="dm-sub dm-phone dm-wrap">${target(r)}</div>`, sortValue: (r) => r.title },
          { key: 'file_name', label: 'Bisher', width: 220 }, { key: 'plan_name', label: 'Neuer Name', width: 300, render: (r) => `<span title="${esc(r.plan_name)}">${esc(r.plan_name)}</span>` },
          { key: 'plan_path', label: 'Ziel', width: 320, render: target, sortValue: (r) => r.plan_problem || r.plan_path }],
        bulkActions: [
          { id: 'apply', label: 'Freigeben und ablegen', onClick: async (sel, t) => {
            try { const r = await DmsApi.req('POST', '/api/imports/apply', { numbers: sel.map((x) => x.number) }); t.clearSelection(); Toast.success(`${r.job.total} werden abgelegt`); follow(reload); } catch (e) { Toast.error(e.message); }
          } },
          { id: 'skip', label: 'Nicht übernehmen', danger: true, onClick: (sel, t) => BHModal.open({ title: `${sel.length} nicht übernehmen?`, danger: true, submitLabel: 'Nicht übernehmen',
            body: '<p>Die Dateien bleiben, wo sie sind, und verschwinden nur aus dieser Liste.</p>',
            onSubmit: async () => { await DmsApi.req('POST', '/api/imports/skip', { numbers: sel.map((x) => x.number) }); t.clearSelection(); reload(); } }) }] },
    };
  }

  return { options, follow };
})();
