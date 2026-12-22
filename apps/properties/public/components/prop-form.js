'use strict';
/** One dialog for every object, built from the schema: new entry, change, archive. Nothing is saved before "Speichern". */
window.PropForm = (() => {
  const { esc } = PropUI;
  const HIDDEN = new Set(['contact_label', 'provider_label', 'authority_label', 'guarantor_label', 'finance_unit_key', 'finance_ref']);
  /** Fields that only some entries have, by the values chosen → names that are not shown (and are sent empty). */
  const UNUSED = {
    bank_account: (v) => (v.kind === 'weg' ? [] : ['weg_property', 'weg_purpose']),
    contract: (v) => (v.subtype === 'house_money' ? ['cost_cents', 'interval', 'payee_account'] : []),
  };
  let schema = null;
  const load = async () => { schema = schema || await PropApi.schema(); return schema; };

  /** The message of the server begins with the label of its field, so it can stand right there. */
  const atField = (e, fields) => {
    const amount = /Bestand|Verrechnung höchstens/.test(e.message) && fields.some(([n]) => n === 'amount_cents') ? 'amount_cents' : undefined;
    e.field = e.field || fields.find(([, d]) => e.message.startsWith(`${d.label}:`))?.[0] || amount; return e;
  };

  /**
   * { object, record?, preset?: { field: value } (fixed, not shown), initial?: { field: value, labels? } (prefilled), hide?, options?: { field: [{ value, label }] },
   *   first?: [fields shown at once, the rest folded], title?, submitLabel?, onDone(saved), extra? } — extra: { lead?, html, mount(dialog, schema), read() → more body, before?(body) async }
   */
  async function open({ object, record = null, preset = {}, initial = {}, hide = [], options = {}, first = null, title, submitLabel, onDone, extra }) {
    const s = await load();
    const def = s.objects[object];
    const targets = def.exactly_one || [];
    const skip = new Set([...hide, ...HIDDEN, ...(record ? [] : Object.keys(preset)), ...(targets.some((t) => preset[t] || record?.[t]) ? targets : [])]);
    // what the app computes (server) is never typed
    const fields = Object.entries(def.fields).filter(([n, d]) => !skip.has(n) && !d.server);
    const start = record || { ...initial, ...preset };
    const picked = {};
    for (const [name, d] of Object.entries(def.fields)) if (['ref', 'master', 'enum', 'contact', 'doc'].includes(d.type) || d.auto || HIDDEN.has(name)) picked[name] = start[name] ?? '';
    const draw = (list) => list.map(([n, d]) => PropFields.html(n, options[n] ? { ...d, type: 'enum' } : d, start[n])).join('');
    const shown = first ? `${extra?.lead || ''}${draw(fields.filter(([n]) => first.includes(n)))}${extra?.html || ''}<details class="pr-more"><summary>Weitere Angaben</summary>${draw(fields.filter(([n]) => !first.includes(n)))}</details>`
      : `${draw(fields)}${extra?.html || ''}`;
    const archive = record ? '<button type="button" class="bh-btn bh-btn-danger pr-archive" data-archive>Archivieren</button>' : '';
    BHModal.open({ title: esc(title || (record ? `${def.label} ${record.number}` : `${def.label} anlegen`)), submitLabel: submitLabel || (record ? 'Speichern' : 'Anlegen'),
      body: `${shown}${archive}`,
      onOpen: (dialog) => {
        const show = () => {
          const unused = UNUSED[object]?.({ ...start, ...picked }) || [];
          fields.forEach(([n]) => dialog.querySelector(`[data-field="${n}"]`)?.toggleAttribute('hidden', unused.includes(n)));
        };
        fields.forEach(([n, d]) => PropFields.mount(dialog, n, d, s, picked, record || initial, options[n], show));
        show();
        extra?.mount(dialog, s);
        dialog.querySelector('[data-archive]')?.addEventListener('click', () => BHModal.open({ title: 'Archivieren', danger: true, submitLabel: 'Archivieren',
          body: `<p>${esc(`${def.label} ${record.number}`)} archivieren? Der Eintrag bleibt im Verlauf erhalten.</p>`,
          onSubmit: async () => { await PropApi.archive(object, record.number, record.version); dialog.close(); Toast.show('Archiviert', 'success'); await onDone(null); } }));
      },
      onSubmit: async (form) => {
        const body = { ...preset };
        const unused = UNUSED[object]?.({ ...start, ...picked }) || [];
        for (const [n, d] of fields) {
          if (unused.includes(n)) { body[n] = ''; continue; }
          try { body[n] = PropFields.read(form, n, options[n] ? { ...d, type: 'enum' } : d, picked); } catch (e) { throw atField(e, fields); }
        }
        for (const n of HIDDEN) if (n in def.fields && picked[n] !== undefined && picked[n] !== '') body[n] = picked[n];
        if (extra) Object.assign(body, extra.read(form));
        await extra?.before?.(body);
        const saved = await (record ? PropApi.update(object, record.number, { ...body, version: record.version }) : PropApi.create(object, body)).catch((e) => { throw atField(e, fields); });
        Toast.show('Gespeichert', 'success');
        await onDone(saved);
      } });
  }

  return { open, load };
})();
