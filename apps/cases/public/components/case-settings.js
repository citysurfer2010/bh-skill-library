'use strict';
/** Settings: the case types with fields, statuses, step template and required documents. One line per entry. */
window.CaseSettings = (() => {
  const esc = (s) => CaseUI.esc(s);
  const list = (text) => String(text || '').split(',').map((s) => s.trim()).filter(Boolean);
  const rows = (text) => String(text).split('\n').map((l) => l.trim()).filter(Boolean).map((l) => l.split('|').map((p) => p.trim()));
  const fieldLine = (f) => [f.key, f.label, f.kind, ...(f.options ? [f.options.join(', ')] : []), ...(f.terms ? [f.terms.join(', '), `${f.positive}, ${f.negative}`] : [])].join(' | ');
  const fieldOf = ([key, label, kind, extra, names]) => ({ key, label, kind: kind || 'text', ...(kind === 'choice' ? { options: list(extra) } : {}),
    ...(kind === 'sum' ? { terms: list(extra), positive: list(names)[0], negative: list(names)[1] } : {}) });
  const extra = ['after', 'requires', 'confirm_unless'];
  const statusLine = (s) => [s.key, s.label, s.phase, ...(extra.some((k) => s[k]) ? extra.map((k) => (s[k] || []).join(', ')) : [])].join(' | ');
  const statusOf = ([key, label, phase, after, requires, confirm]) => ({ key, label, phase, after: list(after), requires: list(requires), confirm_unless: list(confirm) });
  const area = (name, label, value, hint) => `<div class="bh-field"><label class="bh-label" for="cs-t-${name}">${label}</label><textarea id="cs-t-${name}" name="${name}" class="bh-input cs-area" rows="4">${esc(value)}</textarea><span class="cs-muted">${hint}</span></div>`;
  const field = (name, label, value, extra = '') => `<div class="bh-field"><label class="bh-label" for="cs-t-${name}">${label}</label><input id="cs-t-${name}" name="${name}" class="bh-input" value="${esc(value)}" autocomplete="off" ${extra}></div>`;

  function edit(type, meta, onSaved) {
    const t = type || { key: '', label: '', icon: 'folder', sort: 200, active: true, topic_label: '', fields: [], checklist: [], documents: [],
      statuses: [['open', 'Offen'], ['in_progress', 'In Arbeit'], ['waiting', 'Wartet auf andere'], ['done', 'Erledigt']].map(([k, label]) => ({ key: k, label, phase: k })) };
    let icon = t.icon;
    BHModal.open({ title: type ? esc(t.label) : 'Neue Vorgangsart', body: `
      ${type ? '' : field('key', 'Kürzel', '', 'required pattern="[a-z][a-z0-9_]*"')}${field('label', 'Bezeichnung', t.label, 'required maxlength="60"')}
      <div class="bh-field"><span class="bh-label">Symbol</span><div data-icon></div></div>
      ${field('sort', 'Reihenfolge', t.sort, 'inputmode="numeric"')}${field('topic_label', 'Bezeichnung für Thema / Jahr', t.topic_label)}
      <label class="cs-check"><input type="checkbox" name="active" ${t.active ? 'checked' : ''}> Aktiv</label>
      ${area('fields', 'Zusatzfelder', t.fields.map(fieldLine).join('\n'), 'Je Zeile: kuerzel | Bezeichnung | text, date, year, number, money, contact, choice (| Werte) oder sum (| Felder | Plus, Minus)')}
      ${area('statuses', 'Status', t.statuses.map(statusLine).join('\n'), 'Je Zeile: kuerzel | Bezeichnung | open, in_progress, waiting oder done (| nur nach | Pflichtfelder | ohne Grund nur nach)')}
      ${area('checklist', 'Vorlage (Schritte)', t.checklist.join('\n'), 'Je Zeile ein Schritt, wird als Untervorgang angelegt')}
      ${area('documents', 'Unterlagen', t.documents.join('\n'), 'Je Zeile eine Unterlage zum Abhaken und Verknüpfen')}`,
      onOpen: (d) => { const s = BHSelectCore.create(d.querySelector('[data-icon]'), { value: icon, label: 'Symbol', options: meta.icons.map((i) => ({ value: i, label: i })), onChange: (v) => { icon = v; s.update({ value: v }); } }); },
      onSubmit: async (form) => {
        const f = form.elements;
        await CasesApi.saveType(type ? t.key : f.key.value.trim(), { label: f.label.value, icon, sort: Number(f.sort.value) || 0, topic_label: f.topic_label.value, active: f.active.checked,
          fields: rows(f.fields.value).map(fieldOf), statuses: rows(f.statuses.value).map(statusOf), checklist: f.checklist.value.split('\n'), documents: f.documents.value.split('\n') });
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
