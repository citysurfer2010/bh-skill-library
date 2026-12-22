'use strict';
/** "Zuordnung": the case and the flat of a shipment, both changeable until it is sent, and where the PDF is filed afterwards. */
window.DispatchFiling = (() => {
  const { esc } = DispatchUI;
  let lists = null; // asked once per page load

  const open = (s) => !s.locked && !s.running && s.status !== 'Verworfen';
  const document = (ref) => `<a href="/dms/d/${esc(ref)}">${esc(ref)}</a>`;

  function filed(s) {
    if (s.archive_state === 'open') return `<p class="vs-bad">Noch nicht im DMS${s.archive_error ? `: ${esc(s.archive_error)}` : ''}</p><button type="button" class="bh-btn bh-btn-sm" data-archive>Jetzt ablegen</button>`;
    if (s.archive_state === 'done') return `<p>Im DMS: ${[...s.attachments.map((a) => a.document_ref), s.proof_ref].filter(Boolean).map(document).join(', ')}</p>`;
    return '<p class="vs-muted">Nach dem Versenden werden PDF und Versandnachweis automatisch im DMS abgelegt.</p>';
  }

  function html(s) {
    const value = (ref, text) => (ref ? text : '<span class="vs-muted">Nicht zugeordnet</span>');
    const caseLine = s.case_ref ? `<div class="vs-linkline"><a href="/cases/c/${esc(s.case_ref)}">Vorgang ${esc(s.case_ref)} öffnen</a> <span data-case></span></div>` : '';
    const field = (name, label, ref, text) => `<div class="bh-field"><span class="bh-label">${label}</span>${open(s) ? `<div data-assign="${name}"></div>` : `<div>${value(ref, text)}</div>`}</div>`;
    return `<div class="vs-block"><h2>Zuordnung</h2>${field('case', 'Vorgang', s.case_ref, esc(s.case_ref))}${caseLine}${field('unit', 'Wohnung', s.unit_key, esc(s.context || s.unit_key))}${filed(s)}</div>`;
  }

  /** The two selects; what is stored now is always an entry, also when it is no longer in the list. */
  async function mount(host, s, save) {
    const slot = (name) => host.querySelector(`.vs-rec[data-number="${s.number}"] [data-assign="${name}"]`);
    if (!slot('case')) return;
    const draw = () => {
      const one = (name, label, value, text, list, none, onChange) => {
        const el = slot(name); if (!el) return;
        const known = list.items.some((x) => x.value === value);
        el.replaceChildren(); el.className = '';
        BHSelectCore.create(el, { value, label, placeholder: 'Bitte wählen', searchPlaceholder: `${label} suchen`, onChange: (v) => { if (v !== value) onChange(v, list.items.find((x) => x.value === v)); },
          options: [{ value: '', label: none }, ...(value && !known ? [{ value, label: text || value }] : []), ...list.items] });
      };
      one('case', 'Vorgang', s.case_ref, s.case_ref, lists?.cases || { items: [] }, 'Kein Vorgang', (v) => save({ case_ref: v }));
      one('unit', 'Wohnung', s.unit_key, s.context, lists?.units || { items: [] }, 'Keine Wohnung', (v, u) => save({ unit_key: v, context: u?.label || '' }));
    };
    draw();
    if (lists) return;
    const got = await DispatchApi.assignments().catch(() => null);
    if (!got) return;
    // a list that did not come is asked again with the next drawing
    if (!got.cases.error && !got.units.error) lists = got;
    const before = lists; lists = got; if (!host.querySelector('[data-assign] [aria-expanded="true"]')) draw(); lists = before;
  }

  return { html, mount };
})();
