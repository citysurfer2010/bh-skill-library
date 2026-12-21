'use strict';
/**
 * „Bezeichnungen“ in the settings (/dms/settings/names): templates for title and file name, standard on top, per category and
 * document type below. Empty field = inherits (placeholder „erbt: …“). Chips insert placeholders at the cursor, the preview shows a real
 * document of the level, after saving „Übernehmen“ renames the documents concerned (50 per call).
 * NamesView.render(host)
 */
window.NamesView = (() => {
  const esc = AppShell.esc;
  const bound = new WeakSet(); // the host stays between pages: listen once
  let seq = 0; let active = null; let timer = null; let ticket = 0; let data = null;
  const FIELDS = [['title_tpl', 'Bezeichnung'], ['file_tpl', 'Dateiname']];
  const key = (l) => `${l.scope}|${l.key}`;
  const inheritText = (l, f) => `erbt: ${l.inherits[f].value} (${l.inherits[f].from})`;

  const CHEV = '<svg class="nm-chev" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>';
  const badge = (n) => (n ? ' <span class="dm-badge" data-own>eigene Vorlage</span>' : ' <span data-own></span>');

  function block(l) {
    const n = (seq += 1);
    const fields = FIELDS.map(([f, label]) => `<div class="dm-field"><label class="bh-label" for="nm-${f}-${n}">${label}</label>
      <textarea id="nm-${f}-${n}" rows="1" class="bh-input nm-input" data-field="${f}" placeholder="${esc(inheritText(l, f))}" autocomplete="off" spellcheck="false">${esc(l.own[f] || '')}</textarea>
      <div class="nm-ex dm-sub" data-ex="${f}" aria-live="polite"></div></div>`).join('');
    return `<div class="nm-level" data-level="${esc(key(l))}" data-scope="${esc(l.scope)}" data-key="${esc(l.key)}">${fields}<div class="nm-src dm-sub"></div>
      <div class="dm-actions"><button type="button" class="bh-btn" data-inherit>${l.scope === 'default' ? 'Zurücksetzen' : 'Erben'}</button><button type="button" class="bh-btn bh-btn-primary" data-save>Speichern</button></div>
      <div class="nm-note dm-hint" aria-live="polite"></div></div>`;
  }
  const own = (l) => (l.own.title_tpl ? 1 : 0) + (l.own.file_tpl ? 1 : 0);

  function types(cat) {
    return data.levels.filter((l) => l.scope === 'doc_type' && l.category === cat).map((l) => `<details class="nm-type"><summary>${CHEV}<span>${esc(l.label)}</span>${badge(own(l))}</summary>${block(l)}</details>`).join('');
  }
  function html() {
    const std = data.levels.find((l) => l.scope === 'default');
    const cats = data.levels.filter((l) => l.scope === 'category').map((l) => {
      const inner = data.levels.filter((t) => t.scope === 'doc_type' && t.category === l.key && own(t)).length;
      return `<details class="nm-cat" data-cat="${esc(l.key)}"><summary>${CHEV}<span>${esc(l.label)}</span>${badge(own(l))}${inner ? ` <span class="dm-sub">${inner} Dokumentarten mit eigener Vorlage</span>` : ''}</summary>
      ${block(l)}<h4 class="nm-sub">Dokumentarten</h4><div class="nm-types" data-types></div></details>`; }).join('');
    const chips = data.placeholders.map((p) => `<button type="button" class="bh-btn nm-chip" data-ph="${esc(p.name)}" title="${esc(`${p.help}, z. B. ${p.example}`)}">{${esc(p.name)}}</button>`).join('');
    return `<header class="app-topbar"><div><h1>Bezeichnungen</h1><div class="sub">Wie sich Bezeichnung und Dateiname aus den Metadaten zusammensetzen. Leere Werte entfallen samt Trennzeichen. Eine Vorlage gilt für ihre Ebene und alles darunter, solange eine genauere nichts anderes sagt.</div></div></header>
      <div class="dm-settings nm-page"><section class="nm-tools" aria-label="Platzhalter"><div class="nm-chips">${chips}</div>
        <p class="dm-hint">Feld anklicken, dann ein Platzhalter einfügen. Mit | wählt der erste Platzhalter mit Wert ({Bezug|Absender}), mit || die erste Vorlage mit Ergebnis, {Absender:60} kürzt, {Datum:JJMMTT} formatiert.</p></section>
        <section class="dm-group"><h3 class="dm-group-title">Standard</h3>${block(std)}</section>
        <section class="dm-group"><h3 class="dm-group-title">Kategorien und Dokumentarten</h3>${cats}</section></div>`;
  }

  /** the field grows with its text (a template is long, the phone would cut it) */
  const grow = (el) => { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px`; };
  const growAll = (root) => root.querySelectorAll('.nm-input').forEach(grow);

  async function preview(lvl) {
    const mine = (lvl.dataset.ticket = String(ticket += 1)); const body = { scope: lvl.dataset.scope, key: lvl.dataset.key };
    for (const el of lvl.querySelectorAll('.nm-input')) body[el.dataset.field] = el.value;
    const show = (f, v, err) => { const ex = lvl.querySelector(`[data-ex="${f}"]`); ex.className = `nm-ex ${err ? 'dm-warn' : 'dm-sub'}`; ex.textContent = err || `→ ${v}`; };
    try {
      const r = await DmsApi.req('POST', '/api/name-templates/preview', body);
      if (lvl.dataset.ticket !== mine) return;
      show('title_tpl', r.title, r.titleError); show('file_tpl', r.file, r.fileError);
      lvl.querySelector('.nm-src').textContent = r.sample ? 'Vorschau an einem Beispiel' : `Vorschau an ${r.document.number}`;
    } catch (e) { if (lvl.dataset.ticket === mine) show('title_tpl', '', e.message); }
  }

  async function saved(lvl) {
    const note = lvl.querySelector('.nm-note'); const head = lvl.parentElement.matches('details') ? lvl.parentElement.querySelector(':scope > summary [data-own]') : null;
    if (head) { const n = [...lvl.querySelectorAll('.nm-input')].some((el) => el.value.trim()); head.className = n ? 'dm-badge' : ''; head.textContent = n ? 'eigene Vorlage' : ''; }
    data = await DmsApi.req('GET', '/api/name-templates');
    for (const l of data.levels) for (const el of document.querySelectorAll(`[data-level="${CSS.escape(key(l))}"] .nm-input`)) el.placeholder = inheritText(l, el.dataset.field);
    const { titles, files } = await DmsApi.req('GET', `/api/name-templates/impact?scope=${encodeURIComponent(lvl.dataset.scope)}&key=${encodeURIComponent(lvl.dataset.key)}`);
    if (!titles && !files) { note.textContent = 'Gespeichert. Bestehende Dokumente bleiben unverändert.'; return; }
    note.innerHTML = `Gespeichert. ${titles} Bezeichnungen, ${files} Dateien würden sich ändern. <button type="button" class="bh-btn" data-apply>Übernehmen</button>`;
    note.querySelector('[data-apply]').addEventListener('click', () => confirmApply(lvl, titles, files));
  }

  function confirmApply(lvl, titles, files) {
    BHModal.open({ title: 'Vorlage übernehmen?', submitLabel: 'Übernehmen', busyLabel: 'Benennt um …',
      body: `<p>${titles} Bezeichnungen und ${files} Dateinamen in Drive werden nach der Vorlage neu gesetzt. ${lvl.dataset.scope === 'doc_type' ? '' : `Das erfasst auch alle Dokumentarten ${lvl.dataset.scope === 'default' ? 'und Kategorien ' : ''}darunter; wo dort eine eigene Vorlage gilt, nach dieser. `}Von Hand geschriebene Namen bleiben, nichts wird verschoben.</p>`,
      onSubmit: async () => {
        const todo = titles + files; let after = 0; let changed = 0; let failed = 0; let remaining = 1; const bodyEl = document.getElementById('bh-modal-body');
        while (remaining > 0) {
          const r = await DmsApi.req('POST', '/api/name-templates/apply', { scope: lvl.dataset.scope, key: lvl.dataset.key, after });
          changed += r.changed; failed += r.failed; remaining = r.remaining; after = r.last;
          bodyEl.textContent = `${changed} Dokumente bearbeitet, ${remaining ? `noch ${remaining} offen …` : 'fertig.'}`;
        }
        lvl.querySelector('.nm-note').textContent = `${changed} Dokumente neu benannt${failed ? `, ${failed} Dateien in Drive nicht umbenennbar` : ''} (von etwa ${todo} Änderungen).`;
        if (failed) Toast.error(`${failed} Dateien konnten in Drive nicht umbenannt werden`); else Toast.success('Übernommen');
      } });
  }

  async function render(host) {
    data = await DmsApi.req('GET', '/api/name-templates'); seq = 0; active = null;
    AppShell.render(host, html());
    const std = host.querySelector('.nm-level'); growAll(host); preview(std);
    if (bound.has(host)) return; bound.add(host);
    const fill = (det) => { const t = det.querySelector('[data-types]'); if (t && !t.dataset.done) { t.dataset.done = '1'; t.innerHTML = types(det.dataset.cat); } };
    host.addEventListener('toggle', (e) => { // opened: fields are measured now (hidden ones have no height) and show their example
      const det = e.target; if (!det.matches('.nm-cat, .nm-type') || !det.open) return;
      if (det.matches('.nm-cat')) fill(det);
      growAll(det); const lvl = det.querySelector(':scope > .nm-level'); if (lvl && !lvl.dataset.ticket) preview(lvl);
    }, true);
    host.addEventListener('focusin', (e) => { if (e.target.matches('.nm-input')) { active = e.target; preview(e.target.closest('.nm-level')); } });
    host.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.nm-input')) e.preventDefault(); }); // one line of template, only wrapped
    host.addEventListener('input', (e) => {
      const el = e.target; if (!el.matches('.nm-input')) return;
      if (el.value.includes('\n')) el.value = el.value.replace(/\s*\n\s*/g, ' ');
      active = el; grow(el); clearTimeout(timer); timer = setTimeout(() => preview(el.closest('.nm-level')), 300);
    });
    host.addEventListener('mousedown', (e) => { if (e.target.closest('.nm-chip')) e.preventDefault(); }); // keep the cursor in the field
    host.addEventListener('click', async (e) => {
      const chip = e.target.closest('.nm-chip'); const lvl = e.target.closest('.nm-level');
      if (chip) {
        if (!active || !active.isConnected) { Toast.error('Erst ein Feld wählen'); return; }
        const s = active.selectionStart ?? active.value.length; const t = `{${chip.dataset.ph}}`;
        active.value = active.value.slice(0, s) + t + active.value.slice(active.selectionEnd ?? s); active.focus(); active.setSelectionRange(s + t.length, s + t.length); active.dispatchEvent(new Event('input', { bubbles: true }));
      } else if (lvl && e.target.closest('[data-inherit]')) {
        lvl.querySelectorAll('.nm-input').forEach((el) => { el.value = ''; grow(el); }); lvl.querySelector('.nm-note').textContent = 'Geleert, noch nicht gespeichert.'; preview(lvl);
      } else if (lvl && e.target.closest('[data-save]')) {
        const btn = e.target.closest('[data-save]'); btn.disabled = true;
        try {
          const body = { scope: lvl.dataset.scope, key: lvl.dataset.key }; lvl.querySelectorAll('.nm-input').forEach((el) => { body[el.dataset.field] = el.value.trim() || null; });
          await DmsApi.req('PUT', '/api/name-templates', body); Toast.success('Gespeichert'); await saved(lvl);
        } catch (x) { Toast.error(x.message); } finally { btn.disabled = false; }
      }
    });
  }
  return { render };
})();
