'use strict';
/**
 * The fields of the side panel, kept by key. After a save only what changed is updated: an input that has the focus or
 * holds something not saved yet is never replaced or overwritten.
 * spec: { key, type: 'text'|'area'|'pick'|'contact'|'result'|'check', label, value, half?, parse?, attrs?, options?, save(value) }
 */
window.CaseFields = (() => {
  const esc = (s) => CaseUI.esc(s);
  const parts = new WeakMap();
  const label = (spec, tag = 'label') => `<${tag} class="bh-label" ${tag === 'label' ? `for="cs-f-${spec.key}"` : ''}></${tag}>`;

  /** Typed text → value for the API; null = wrong format (the message is shown). */
  function read(el, parse) {
    if (!parse) return el.value;
    const value = parse === 'date' ? CaseUI.parseDate(el.value) : CaseUI.parseAmount(el.value);
    if (value === null) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
    if (value === null) Toast.show(parse === 'date' ? 'Datum bitte als TT.MM.JJJJ' : 'Betrag bitte wie 1.234,56', 'error');
    return value;
  }

  function create(spec) {
    const el = document.createElement('div');
    const part = { spec };
    el.dataset.k = spec.key;
    el.className = `bh-field${spec.half ? ' cs-half' : ''}`;
    if (spec.type === 'check') {
      el.innerHTML = `<label class="cs-check"><input type="checkbox" data-private> <span></span></label>${spec.hint ? `<small class="cs-muted">${esc(spec.hint)}</small>` : ''}`;
      part.input = el.querySelector('input');
      part.input.addEventListener('change', () => part.spec.save(part.input.checked));
    } else if (spec.type === 'result') {
      el.className = 'cs-result';
      el.innerHTML = '<span class="bh-label"></span><strong></strong>';
    } else if (spec.type === 'pick' || spec.type === 'contact') {
      el.innerHTML = `${label(spec, 'span')}<div data-pick="${esc(spec.key)}"></div>`;
      const host = el.lastElementChild;
      if (spec.type === 'pick') part.select = BHSelectCore.create(host, { value: spec.value, label: spec.label, placeholder: 'Wählen', options: spec.options, onCreate: spec.create, onChange: (v) => { part.select.update({ value: v }); part.spec.save(v); } });
      else part.picker = CasePicker.mount(host, { kind: 'contact', label: spec.label, value: spec.value?.ref, currentLabel: spec.value?.label, none: 'Keine Angabe', onPick: (item) => part.spec.save(item ? { ref: item.ref, label: item.label } : '') });
      if (spec.company) part.company = CaseCompany.mount(el, (value) => part.spec.save(value));
    } else {
      el.innerHTML = `${label(spec)}${spec.type === 'area' ? `<textarea id="cs-f-${esc(spec.key)}" class="bh-input cs-area" rows="4"></textarea>` : `<input id="cs-f-${esc(spec.key)}" class="bh-input" autocomplete="off" ${spec.attrs || ''}>`}`;
      part.input = el.lastElementChild;
      part.input.value = part.saved = spec.value || '';
      part.input.addEventListener('change', () => {
        if (el.dataset.gone) return;
        const value = read(part.input, part.spec.parse);
        if (value === null) return;
        part.sent = part.input.value;
        part.spec.save(value);
      });
    }
    parts.set(el, part);
    return el;
  }

  const dirty = (part) => part.input && part.input.type !== 'checkbox' && part.input.value !== part.saved && part.input.value !== part.sent;

  function update(el, spec) {
    const part = parts.get(el);
    part.spec = spec;
    const title = el.querySelector('.bh-label');
    if (title && title.textContent !== spec.label) title.textContent = spec.label;
    if (spec.type === 'check') { el.querySelector('span').textContent = spec.label; part.input.checked = !!spec.value; } else if (spec.type === 'result') el.lastElementChild.textContent = spec.value;
    else if (part.select) part.select.update({ value: spec.value, options: spec.options });
    else if (part.picker) { part.picker.set(spec.value?.ref || '', spec.value?.label); part.company?.show(spec.value?.ref || ''); }
    else {
      const value = spec.value || '';
      // untouched, or exactly what was sent: show what the server made of it
      if (!dirty(part) && (part.input !== document.activeElement || part.input.value === part.saved)) { if (part.input.value !== value) part.input.value = value; part.sent = undefined; }
      part.saved = value;
    }
  }

  /** Bring the fields of one box in line with the specs; elements stay where they are. */
  function sync(box, specs) {
    const keys = new Set(specs.map((s) => s.key));
    const have = new Map([...box.querySelectorAll(':scope > [data-k]')].map((el) => [el.dataset.k, el]));
    for (const [key, el] of have) {
      if (keys.has(key) || el.contains(document.activeElement) || dirty(parts.get(el))) continue;
      el.dataset.gone = '1'; el.remove(); have.delete(key);
    }
    let at = box.firstElementChild;
    for (const spec of specs) {
      while (at && !keys.has(at.dataset.k)) at = at.nextElementSibling;
      const el = have.get(spec.key) || create(spec);
      if (el === at) at = at.nextElementSibling; else box.insertBefore(el, at);
      update(el, spec);
    }
  }

  return { sync };
})();
