'use strict';
/**
 * Choosing from a long list: the search runs at the server, the current value is always shown.
 *   PropPicker.create(host, { label, value, text, find(q) → { items: [{ ref, label }], shown, total }, onChange(ref, label), manual? })
 * swap: true → the search field only shows while nothing is chosen.
 * manual(q) → true: what was typed is a valid value of its own (a number typed while the other app is away).
 */
window.PropPicker = (() => {
  const { esc } = PropUI;

  function create(host, o) {
    let value = o.value || ''; let text = o.text || o.value || ''; let ticket = 0; let timer = null;
    host.innerHTML = `<div class="pr-picker"><div class="pr-picked" data-current></div>
      <input type="search" class="bh-input" data-q placeholder="Suchen …" aria-label="${esc(`${o.label} suchen`)}" autocomplete="off">
      <ul class="pr-list pr-options" data-options hidden></ul></div>`;
    const current = host.querySelector('[data-current]'); const input = host.querySelector('[data-q]'); const list = host.querySelector('[data-options]');

    function show() {
      input.hidden = !!(o.swap && value);
      current.innerHTML = value ? `<span class="pr-row-text"><span>${esc(text)}</span><span class="pr-muted">${esc(value === text ? '' : value)}</span></span><button type="button" class="bh-btn" data-clear>Entfernen</button>` : '<span class="pr-muted">Noch nichts gewählt.</span>';
    }
    function choose(ref, label) { value = ref; text = label || ref; input.value = ''; list.hidden = true; show(); o.onChange(ref, ref ? text : ''); }

    async function search() {
      const mine = ++ticket; const q = input.value.trim();
      try {
        const data = await o.find(q);
        if (mine !== ticket) return;
        list.innerHTML = `${data.items.map((x) => `<li><button type="button" class="pr-row" data-ref="${esc(x.ref)}" data-label="${esc(x.label)}"><span class="pr-row-text"><span>${esc(x.label)}</span><span class="pr-muted">${esc(x.ref)}</span></span></button></li>`).join('')}
          <li class="pr-muted">${esc(data.total > data.items.length ? `${data.shown}: bitte genauer suchen` : data.total ? data.shown : 'Keine Treffer')}</li>`;
      } catch (e) {
        if (mine !== ticket) return;
        list.innerHTML = `<li class="pr-muted">${esc(e.message)}</li>${o.manual?.(q) ? `<li><button type="button" class="pr-row" data-ref="${esc(q.toUpperCase())}" data-label="${esc(q.toUpperCase())}">${esc(q.toUpperCase())} übernehmen</button></li>` : ''}`;
      }
      list.hidden = false;
    }
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(search, 200); });
    input.addEventListener('focus', search);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
    host.addEventListener('click', (e) => {
      if (e.target.closest('[data-clear]')) { e.preventDefault(); choose('', ''); return; }
      const hit = e.target.closest('[data-ref]');
      if (hit) { e.preventDefault(); choose(hit.dataset.ref, hit.dataset.label); }
    });
    show();
  }

  /** How the server is asked for a field of the schema. */
  const finder = (d) => (d.type === 'contact' ? (q) => PropApi.targets('contact', q) : d.type === 'doc' ? (q) => PropApi.targets('document', q)
    : async (q) => { const r = await PropApi.list(d.ref, { q, limit: 20 }); return { ...r, items: r.items.map((x) => ({ ref: x.number, label: [x.title, x.labels.building || x.labels.property || x.iban_short].filter(Boolean).join(', ') })) }; });

  return { create, finder };
})();
