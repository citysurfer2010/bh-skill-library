'use strict';
/** Take over flats and contracts from finance, one confirmed entry at a time. Nothing is matched by name. */
window.PropSuggest = (() => {
  const { esc } = PropUI;

  async function dialog(title, object, fields, onSubmit) {
    const s = await PropForm.load();
    const def = s.objects[object].fields;
    const picked = {};
    BHModal.open({ title: esc(title), submitLabel: 'Übernehmen', body: fields.map(([n, required, value]) => PropFields.html(n, { ...def[n], required }, value)).join(''),
      onOpen: (d) => fields.forEach(([n, required, value]) => { picked[n] = value || ''; PropFields.mount(d, n, { ...def[n], required }, s, picked); }),
      onSubmit: async (form) => { const body = {}; for (const [n, required] of fields) body[n] = PropFields.read(form, n, { ...def[n], required }, picked); await onSubmit(body); } });
  }

  /** The unit number is only prefilled from the label; the person confirms building and number. */
  const takeUnit = (u, reload) => dialog(u.label, 'unit', [['building', true], ['unit_no', true, u.label.split(',').length > 1 ? u.label.split(',').pop().trim() : ''], ['kind', true, 'flat'], ['usage', true, 'rented']],
    async ({ kind, ...body }) => { await PropApi.takeOver({ kind: 'unit', ref: u.ref, unit_kind: kind, ...body }); Toast.show('Übernommen', 'success'); await reload(); });

  const takeContract = (c, reload) => dialog(c.label, 'contract', [['unit', false], ['building', false], ['property', false], ['type', true, 'other']],
    async (body) => { await PropApi.takeOver({ kind: 'contract', ref: c.ref, ...body }); Toast.show('Übernommen', 'success'); await reload(); });

  const connectUnit = (u, reload) => dialog(`${u.label} verbinden`, 'contract', [['unit', true]],
    async ({ unit }) => { await PropApi.takeOver({ kind: 'unit', ref: u.ref, unit }); Toast.show('Verbunden', 'success'); await reload(); });

  function view(host, data, reload) {
    const r = PropRelated();
    const row = (title, sub, buttons) => `<li><span class="pr-row"><span class="pr-row-text"><span>${esc(title)}</span><span class="pr-muted">${esc(sub)}</span></span></span>${buttons}</li>`;
    const units = data.units.map((u) => row(u.label, `Finanz-Kennung ${u.ref}`, `<span class="pr-actions">${r.button('Mit vorhandener Einheit verbinden', () => connectUnit(u, reload))}${r.button('Übernehmen', () => takeUnit(u, reload))}</span>`)).join('');
    const contracts = data.contracts.map((c) => row(c.label, [c.ref, c.partner, c.contract_no].filter(Boolean).join(' · '), r.button('Übernehmen', () => takeContract(c, reload)))).join('');
    const block = (title, rows, shown) => `<section class="pr-box"><h3>${title}${rows ? ` <span class="pr-muted">${esc(shown)}</span>` : ''}</h3>${rows ? `<ul class="pr-list">${rows}</ul>` : '<p class="pr-muted">Alles übernommen.</p>'}</section>`;
    host.innerHTML = `<div class="pr-grid">${block('Wohnungen aus Finanzen', units, data.units_shown)}${block('Verträge aus Finanzen', contracts, data.contracts_shown)}</div>`;
    r.bind(host, reload);
  }

  return { view };
})();
