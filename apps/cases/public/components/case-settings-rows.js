'use strict';
/** Editor rows of the type settings: names and choices only. What a row does not show (short name, sum terms, rules) stays as it is. */
window.CaseSettingsRows = (() => {
  const esc = (s) => CaseUI.esc(s);
  const KINDS = { text: 'Text', date: 'Datum', year: 'Jahr', number: 'Zahl', money: 'Betrag', contact: 'Kontakt', choice: 'Auswahl', sum: 'Summe' };
  const PHASES = { open: 'Offen', in_progress: 'In Arbeit', waiting: 'Wartet auf andere', done: 'Erledigt' };
  const ADD = { fields: 'Feld hinzufügen', subtypes: 'Unterart hinzufügen', statuses: 'Status hinzufügen' };
  const options = (map) => Object.entries(map).map(([value, label]) => ({ value, label }));

  /** A short name out of the label that none of the taken ones has. */
  function keyFor(label, taken) {
    const base = label.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '_').replace(/^[^a-z]+|_+$/g, '').slice(0, 36) || 'eintrag';
    let key = base;
    for (let i = 2; taken.includes(key); i += 1) key = `${base}_${i}`;
    return key;
  }

  function select(host, value, label, map, set) {
    const s = BHSelectCore.create(host, { value, label, options: options(map), onChange: (v) => { s.update({ value: v }); set(v); } });
  }

  /** → { read() } ; mounts the rows of one list of a type into host. */
  function mount(host, name, items) {
    const rows = [];
    host.innerHTML = `<div class="cs-stack" data-list></div><button type="button" class="bh-btn" data-add>${ADD[name]}</button>`;
    const list = host.querySelector('[data-list]');
    function add(item) {
      const row = { item, kind: item.kind || 'text', phase: item.phase || 'open', el: document.createElement('div') };
      row.el.className = 'cs-set-row'; row.el.dataset.row = '';
      row.el.innerHTML = `<input class="bh-input" data-label maxlength="60" aria-label="Name" placeholder="Name" value="${esc(item.label || '')}">
        ${name === 'fields' ? (row.kind === 'sum' ? '<span class="cs-muted">Summe</span>' : '<div data-kind></div>') : ''}${name === 'statuses' ? '<div data-phase></div>' : ''}
        ${name === 'fields' ? `<input class="bh-input" data-options aria-label="Werte, mit Komma getrennt" placeholder="Werte, mit Komma getrennt" value="${esc((item.options || []).join(', '))}">` : ''}
        ${name === 'subtypes' ? `<label class="cs-check"><input type="checkbox" data-hidden ${item.hidden ? 'checked' : ''}> Ausgeblendet</label>` : ''}
        <button type="button" class="bh-btn" data-remove>Entfernen</button>`;
      list.appendChild(row.el); rows.push(row);
      const values = row.el.querySelector('[data-options]');
      if (values) values.hidden = row.kind !== 'choice';
      const kind = row.el.querySelector('[data-kind]');
      if (kind) { const { sum: _sum, ...choose } = KINDS; select(kind, row.kind, 'Art', choose, (v) => { row.kind = v; values.hidden = v !== 'choice'; }); }
      const phase = row.el.querySelector('[data-phase]');
      if (phase) select(phase, row.phase, 'Spalte im Board', PHASES, (v) => { row.phase = v; });
      row.el.querySelector('[data-remove]').addEventListener('click', () => { rows.splice(rows.indexOf(row), 1); row.el.remove(); });
      return row;
    }
    items.forEach(add);
    host.querySelector('[data-add]').addEventListener('click', () => add({}).el.querySelector('[data-label]').focus());

    function read() {
      const taken = rows.map((r) => r.item.key).filter(Boolean);
      return rows.map((r) => {
        const label = r.el.querySelector('[data-label]').value.trim();
        if (!label && !r.item.key) return null;
        const out = { ...r.item, label };
        if (name === 'subtypes') return { ...out, hidden: r.el.querySelector('[data-hidden]').checked };
        if (!out.key) { out.key = keyFor(label, taken); taken.push(out.key); }
        if (name === 'statuses') return { ...out, phase: r.phase };
        if (r.kind !== (r.item.kind || 'text')) for (const k of ['options', 'create', 'terms', 'positive', 'negative']) delete out[k];
        out.kind = r.kind;
        if (r.kind === 'choice') out.options = r.el.querySelector('[data-options]').value.split(',').map((s) => s.trim()).filter(Boolean);
        return out;
      }).filter(Boolean);
    }
    return { read };
  }

  return { mount, keyFor };
})();
