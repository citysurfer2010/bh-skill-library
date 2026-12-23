'use strict';
/** Settings: the case types with fields, statuses, step template and required documents. */
window.CaseSettings = (() => {
  const esc = (s) => CaseUI.esc(s);
  const ICONS = { building: 'Gebäude', receipt: 'Beleg', tool: 'Werkzeug', key: 'Schlüssel', file: 'Dokument', percent: 'Prozent', euro: 'Euro', users: 'Personen', code: 'Technik', folder: 'Ordner' };
  const area = (name, label, value, hint) => `<div class="bh-field"><label class="bh-label" for="cs-t-${name}">${label}</label><textarea id="cs-t-${name}" name="${name}" class="bh-input cs-area" rows="4">${esc(value)}</textarea><span class="cs-muted">${hint}</span></div>`;
  const slot = (name, label) => `<div class="bh-field"><span class="bh-label">${label}</span><div class="cs-stack" data-rows="${name}"></div></div>`;
  const field = (name, label, value, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-t-${name}">${label}</label><input id="cs-t-${name}" name="${name}" class="bh-input" value="${esc(value)}" autocomplete="off" ${extra}></div>`;

  function edit(type, meta, onSaved) {
    const t = type || { key: '', label: '', icon: 'folder', sort: 200, active: true, topic_label: '', fields: [], checklist: [], documents: [], group: 'Sonstiges', subtypes: [],
      statuses: [['open', 'Offen'], ['in_progress', 'In Arbeit'], ['waiting', 'Wartet auf andere'], ['done', 'Erledigt']].map(([k, label]) => ({ key: k, label, phase: k })) };
    let icon = t.icon; let group = t.group; const editors = {};
    BHModal.open({ title: type ? esc(t.label) : 'Neue Vorgangsart', body: `
      ${field('label', 'Bezeichnung', t.label, 'required maxlength="60"')}
      <div class="bh-field"><span class="bh-label">Gruppe</span><div data-group></div></div>
      <div class="bh-field"><span class="bh-label">Symbol</span><div data-icon></div></div>
      ${field('sort', 'Reihenfolge', t.sort, 'inputmode="numeric"')}${field('topic_label', 'Zusatzfeld für ein Jahr, z. B. „Abrechnungsjahr“ (leer = kein Feld)', t.topic_label)}
      <label class="cs-check"><input type="checkbox" name="active" ${t.active ? 'checked' : ''}> Aktiv</label>
      ${slot('fields', 'Zusatzfelder')}${slot('subtypes', 'Unterarten')}${slot('statuses', 'Status')}
      ${area('checklist', 'Vorlage (Schritte)', t.checklist.join('\n'), 'Je Zeile ein Schritt, wird als Untervorgang angelegt')}
      ${area('documents', 'Unterlagen', t.documents.join('\n'), 'Je Zeile eine Unterlage zum Abhaken und Verknüpfen')}`,
      onOpen: (d) => { const g = BHSelectCore.create(d.querySelector('[data-group]'), { value: group, label: 'Gruppe', options: meta.groups.map((x) => ({ value: x, label: x })), onChange: (v) => { group = v; g.update({ value: v }); } });
        const s = BHSelectCore.create(d.querySelector('[data-icon]'), { value: icon, label: 'Symbol', options: meta.icons.map((i) => ({ value: i, label: ICONS[i] || 'Ordner' })), onChange: (v) => { icon = v; s.update({ value: v }); } });
        for (const name of ['fields', 'subtypes', 'statuses']) editors[name] = CaseSettingsRows.mount(d.querySelector(`[data-rows="${name}"]`), name, t[name]); },
      onSubmit: async (form) => {
        const f = form.elements;
        const key = type ? t.key : CaseSettingsRows.keyFor(f.label.value.trim(), meta.types.map((x) => x.key));
        await CasesApi.saveType(key, { label: f.label.value, icon, group, subtypes: editors.subtypes.read(), sort: Number(f.sort.value) || 0, topic_label: f.topic_label.value, active: f.active.checked,
          fields: editors.fields.read(), statuses: editors.statuses.read(), checklist: f.checklist.value.split('\n'), documents: f.documents.value.split('\n') });
        Toast.show('Gespeichert', 'success');
        onSaved();
      } });
  }

  function render(host, meta, onSaved) {
    const page = BHListPage.render(host, { title: 'Einstellungen', sub: 'Vorgangsarten mit Zusatzfeldern, Status, Vorlage und Unterlagen.', countLabel: ['Vorgangsart', 'Vorgangsarten'],
      topActions: [{ label: 'Neue Art', primary: true, onClick: () => edit(null, meta, onSaved) }],
      table: { storageKey: 'cases-types', rowId: (r) => r.key, columns: [
        { key: 'label', label: 'Vorgangsart', width: 280, render: (r) => `<button type="button" class="cs-linkbtn" data-type="${esc(r.key)}">${CaseUI.icon(r.icon)} ${esc(r.label)}</button><div class="cs-muted cs-phone">${esc(r.statuses.map((s) => s.label).join(', '))}${r.active ? '' : ' · Nicht aktiv'}</div>` },
        { key: 'statuses', label: 'Status', width: 360, render: (r) => esc(r.statuses.map((s) => s.label).join(', ')), sortable: false },
        { key: 'active', label: 'Aktiv', width: 100, render: (r) => (r.active ? 'Ja' : 'Nein') }] } });
    page.table.setRows(meta.types);
    page.contentEl.addEventListener('click', (e) => { const b = e.target.closest('[data-type]'); if (b) edit(meta.types.find((t) => t.key === b.dataset.type), meta, onSaved); });
  }

  return { render };
})();
