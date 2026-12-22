'use strict';
/**
 * A choice out of another app: the server searches, the current value is always among the options, and a shortened list says so.
 * o: { kind, type?, label, placeholder, value, currentLabel, none, exclude(ref), onPick(item|null) } → { set(value, label) }
 */
window.CasePicker = (() => {
  function mount(host, o) {
    host.innerHTML = '<input type="search" class="bh-input cs-picker-q" placeholder="Suchen …" autocomplete="off" hidden><div></div><span class="cs-muted"></span>';
    const [query, box, hint] = host.children;
    query.setAttribute('aria-label', `${o.label} suchen`);
    let value = o.value || ''; let current = o.currentLabel || ''; let found = []; let ticket = 0; let timer = null;
    const options = () => {
      const list = found.map((x) => ({ value: x.ref, label: x.label, hint: x.hint }));
      if (value && !list.some((x) => x.value === value)) list.unshift({ value, label: current || value });
      return o.none ? [{ value: '', label: o.none }, ...list] : list;
    };
    const select = BHSelectCore.create(box, { value, label: o.label, placeholder: o.placeholder || 'Wählen', options: options(), onChange: (v) => {
      const item = found.find((x) => x.ref === v) || null;
      // the current value again, or one that is not loaded: nothing to save, and never a reason to empty the field
      if (v === value || (v && !item)) { select.update({ value }); return; }
      value = v; current = item?.label || '';
      select.update({ value });
      o.onPick(item);
    } });
    async function load(q) {
      const mine = ++ticket;
      try {
        const r = await CasesApi.targets(o.kind, q, o.type);
        if (mine !== ticket) return;
        found = o.exclude ? r.items.filter((x) => !o.exclude(x.ref)) : r.items;
        const cut = r.total > r.items.length;
        if (cut || q) query.hidden = false;
        hint.textContent = cut ? `Die ersten ${r.items.length} von ${r.total}. Bitte suchen.` : found.length ? '' : 'Keine Treffer';
        select.update({ options: options() });
      } catch (e) { if (mine === ticket) hint.textContent = e.message; }
    }
    query.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => load(query.value.trim()), 250); });
    // typing in the search field is no change of the form around it
    query.addEventListener('change', (e) => e.stopPropagation());
    query.addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
    load('');
    return { set(v, label) { if (v === value) return; value = v || ''; current = label || ''; select.update({ value, options: options() }); } };
  }

  return { mount };
})();
