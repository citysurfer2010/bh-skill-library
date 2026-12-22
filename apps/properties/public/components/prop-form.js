'use strict';
/** One dialog for every object, built from the schema: new entry, change, archive. Nothing is saved before "Speichern". */
window.PropForm = (() => {
  const { esc } = PropUI;
  const HIDDEN = new Set(['contact_label', 'provider_label', 'finance_unit_key', 'finance_ref']);
  let schema = null;
  const load = async () => { schema = schema || await PropApi.schema(); return schema; };

  /** { object, record?, preset?: { field: value }, hide?, first?: [fields shown at once, the rest folded], title?, onDone(saved), extra? } — extra: { lead?, html, mount(dialog, schema), read() → more body } */
  async function open({ object, record = null, preset = {}, hide = [], first = null, title, onDone, extra }) {
    const s = await load();
    const def = s.objects[object];
    const targets = def.exactly_one || [];
    const skip = new Set([...hide, ...HIDDEN, ...(record ? [] : Object.keys(preset)), ...(targets.some((t) => preset[t] || record?.[t]) ? targets : [])]);
    const fields = Object.entries(def.fields).filter(([n]) => !skip.has(n));
    const start = record || preset;
    const picked = {};
    for (const [name, d] of Object.entries(def.fields)) if (['ref', 'master', 'enum', 'contact', 'doc'].includes(d.type) || d.auto || HIDDEN.has(name)) picked[name] = start[name] ?? '';
    const draw = (list) => list.map(([n, d]) => PropFields.html(n, d, start[n])).join('');
    const shown = first ? `${extra?.lead || ''}${draw(fields.filter(([n]) => first.includes(n)))}${extra?.html || ''}<details class="pr-more"><summary>Weitere Angaben</summary>${draw(fields.filter(([n]) => !first.includes(n)))}</details>`
      : `${draw(fields)}${extra?.html || ''}`;
    const archive = record ? '<button type="button" class="bh-btn bh-btn-danger pr-archive" data-archive>Archivieren</button>' : '';
    BHModal.open({ title: esc(title || (record ? `${def.label} ${record.number}` : `${def.label} anlegen`)), submitLabel: record ? 'Speichern' : 'Anlegen',
      body: `${shown}${archive}`,
      onOpen: (dialog) => {
        fields.forEach(([n, d]) => PropFields.mount(dialog, n, d, s, picked, record));
        extra?.mount(dialog, s);
        dialog.querySelector('[data-archive]')?.addEventListener('click', () => BHModal.open({ title: 'Archivieren', danger: true, submitLabel: 'Archivieren',
          body: `<p>${esc(`${def.label} ${record.number}`)} archivieren? Der Eintrag bleibt im Verlauf erhalten.</p>`,
          onSubmit: async () => { await PropApi.archive(object, record.number, record.version); dialog.close(); Toast.show('Archiviert', 'success'); await onDone(null); } }));
      },
      onSubmit: async (form) => {
        const body = { ...preset };
        for (const [n, d] of fields) body[n] = PropFields.read(form, n, d, picked);
        for (const n of HIDDEN) if (n in def.fields && picked[n] !== undefined && picked[n] !== '') body[n] = picked[n];
        if (extra) Object.assign(body, extra.read(form));
        const saved = record ? await PropApi.update(object, record.number, { ...body, version: record.version }) : await PropApi.create(object, body);
        Toast.show('Gespeichert', 'success');
        await onDone(saved);
      } });
  }

  return { open, load };
})();
