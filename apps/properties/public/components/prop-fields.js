'use strict';
/** One form field per type of the schema: its HTML, its control and how its value is read back. */
window.PropFields = (() => {
  const { esc } = PropUI;
  const PICK = ['ref', 'master', 'enum', 'contact', 'doc'];

  function html(name, d, value) {
    const label = `<span class="bh-label${d.required ? ' bh-label-required' : ''}">${esc(d.label)}</span>`;
    if (d.type === 'bool' && !d.auto) return `<label class="pr-check"><input type="checkbox" name="${name}" ${value ? 'checked' : ''}> ${esc(d.label)}</label>`;
    if (PICK.includes(d.type) || d.auto) return `<div class="bh-field" data-field="${name}">${label}<div data-pick="${name}"></div></div>`;
    const shown = d.type === 'cents' ? PropUI.amount(value) : d.type === 'date' ? PropUI.date(value) : d.type === 'real' ? PropUI.number(value) : value ?? '';
    const hint = d.type === 'date' ? 'placeholder="TT.MM.JJJJ" inputmode="decimal"' : d.type === 'cents' ? 'placeholder="0,00" inputmode="decimal"' : ['int', 'real'].includes(d.type) ? 'inputmode="decimal"' : '';
    return `<label class="bh-field" data-field="${name}">${label}<input class="bh-input" name="${name}" value="${esc(shown)}" ${hint} ${d.required ? 'required' : ''} autocomplete="off"></label>`;
  }

  /** → the value for the API; throws with the field name when the text does not fit the type. */
  function read(form, name, d, picked) {
    if (d.auto) return picked[name] === '' || picked[name] === undefined ? '' : String(picked[name]) === 'true';
    if (d.type === 'bool') return form.elements[name].checked;
    if (PICK.includes(d.type)) {
      if (d.required && !picked[name]) throw new Error(`${d.label}: bitte wählen`);
      return picked[name] ?? '';
    }
    const text = form.elements[name].value.trim();
    if (d.type === 'date') { const v = PropUI.parseDate(text); if (v === null) throw new Error(`${d.label}: bitte als TT.MM.JJJJ`); return v; }
    if (d.type === 'cents') { const v = PropUI.parseAmount(text); if (v === null) throw new Error(`${d.label}: bitte als Betrag, z. B. 1.234,50`); return v; }
    if (d.type === 'real' || d.type === 'int') {
      if (!text) return '';
      const v = Number(text.replace(/\./g, '').replace(',', '.'));
      if (!Number.isFinite(v)) throw new Error(`${d.label}: bitte als Zahl`);
      return v;
    }
    return text;
  }

  /** Short fixed lists are a dropdown; records, contacts and documents are searched at the server. picked[name] follows the choice. */
  function mount(root, name, d, schema, picked, record, options, changed = () => {}) {
    const host = root.querySelector(`[data-pick="${name}"]`);
    if (!host) return;
    if (options || d.type === 'enum' || d.type === 'master' || d.auto) {
      let list = options || (d.auto ? [{ value: 'true', label: 'Ja' }, { value: 'false', label: 'Nein' }] : d.type === 'enum' ? Object.entries(d.values).map(([value, label]) => ({ value, label }))
        : schema.masters[d.master].filter((m) => (!d.scope || m.scope === d.scope) && m.key !== 'property_tax').map((m) => ({ value: m.key, label: m.label })));
      if (!d.required) list = [{ value: '', label: d.auto || 'Keine Angabe' }, ...list];
      const select = BHSelectCore.create(host, { value: String(picked[name] ?? ''), label: d.label, placeholder: 'Wählen', options: list, onChange: (v) => { picked[name] = v; select.update({ value: v }); changed(); } });
      return;
    }
    const nameField = name.replace('_ref', '_label');
    PropPicker.create(host, { label: d.label, value: picked[name], find: PropPicker.finder(d),
      text: record?.labels?.[name] || (d.type === 'contact' ? record?.[nameField] : '') || picked[name],
      manual: (q) => (d.type === 'contact' && /^c\d{6}$/i.test(q)) || (d.type === 'doc' && /^d\d{6}$/i.test(q)),
      onChange: (ref, label) => { picked[name] = ref; if (d.type === 'contact') picked[nameField] = label === ref ? '' : label; changed(); } });
  }

  return { html, read, mount };
})();
