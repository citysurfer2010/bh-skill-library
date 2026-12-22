'use strict';
/** Which fields a case shows: the upper box (status, who, dates) and "Angaben" with the fields of its type. */
window.CaseSpecs = (() => {
  const text = (key, label, value, save, extra = {}) => ({ key, type: 'text', label, value: value || '', save, ...extra });
  const date = (key, label, value, save, extra = {}) => text(key, label, CaseUI.date(value), save, { parse: 'date', attrs: 'placeholder="TT.MM.JJJJ" inputmode="decimal"', ...extra });
  const pick = (key, label, value, options, save, extra = {}) => ({ key, type: 'pick', label, value, options, save, ...extra });
  const entries = (map) => Object.entries(map).map(([value, label]) => ({ value, label }));

  /** Trade or other sub type: search, or type a new one and create it. */
  function subtype(c, type, h) {
    const options = [{ value: '', label: 'Keine Angabe' }, ...type.subtypes.filter((s) => !s.hidden || s.key === c.subtype).map((s) => ({ value: s.key, label: s.label }))];
    return pick('subtype', 'Unterart', c.subtype || '', options, (v) => h.save({ subtype: v }), { create: (text) => h.addSubtype(type.key, text) });
  }

  /** h: { meta, me, save(patch), askName(kind), addSubtype(type, label) } */
  function main(c, h) {
    const type = h.meta.types.find((t) => t.key === c.type);
    const put = (key) => (v) => h.save({ [key]: v });
    const statuses = [...type.statuses.map((s) => ({ value: s.key, label: s.label, hint: h.meta.phases[s.phase] })), { value: 'cancelled', label: 'Abgebrochen' }];
    return [
      pick('status', 'Status', c.status, statuses, put('status')),
      subtype(c, type, h),
      text('next_step', 'Nächster Schritt', c.next_step, put('next_step')),
      pick('who', 'Wer ist dran', CaseUI.whoValue(c, h.me), CaseUI.whoOptions(h.meta, h.me), (v) => (CaseUI.needsName(v) ? h.askName(v) : h.save(CaseUI.whoPatch(v)))),
      ...(CaseUI.needsName(c.assignee_kind) && !c.assignee_ref ? [text('assignee_label', 'Name', c.assignee_label, (v) => h.save({ assignee_kind: c.assignee_kind, assignee_label: v }))] : []),
      date('due_on', 'Frist', c.due_on, put('due_on'), { half: true }),
      date('remind_on', 'Wiedervorlage', c.remind_on, put('remind_on'), { half: true }),
      ...(c.phase === 'waiting' || c.waiting_for ? [text('waiting_for', 'Wartet auf', c.waiting_for, put('waiting_for'))] : []),
    ];
  }

  function custom(c, type, h) {
    return type.fields.map((f) => {
      const key = `fields.${f.key}`; const value = c.fields[f.key]; const save = (v) => h.save({ fields: { [f.key]: v } });
      if (f.kind === 'date') return date(key, f.label, value, save);
      if (f.kind === 'money') return text(key, `${f.label} (Euro)`, CaseUI.amount(value), save, { parse: 'amount', attrs: 'inputmode="decimal"' });
      if (f.kind === 'choice') return pick(key, f.label, value || '', [{ value: '', label: ['location', 'work_kind', 'frequent_use'].includes(f.key) ? 'Unbekannt' : 'Keine Angabe' }, ...f.options.map((o) => ({ value: o, label: o }))], save);
      if (f.kind === 'contact') return { key, type: 'contact', label: f.label, value, save, company: f.create === 'company' };
      if (f.kind === 'sum') {
        const r = c.results.find((x) => x.key === f.key);
        return { key, type: 'result', label: f.label, value: r ? `${r.text} ${CaseUI.amount(Math.abs(r.cents))} €` : 'Noch offen' };
      }
      return text(key, f.label, value, save, f.kind === 'text' ? {} : { attrs: 'inputmode="decimal"' });
    });
  }

  function details(c, h) {
    const type = h.meta.types.find((t) => t.key === c.type);
    const put = (key) => (v) => h.save({ [key]: v });
    return [
      text('title', 'Titel', c.title, put('title'), { attrs: 'maxlength="200"' }),
      pick('type', 'Art', c.type, CaseUI.typeOptions(h.meta, h.meta.types.filter((t) => t.active || t.key === c.type)), put('type'), { half: true }),
      pick('priority', 'Priorität', c.priority, entries(h.meta.priorities), put('priority'), { half: true }),
      text('topic', type.topic_label || 'Thema / Jahr', c.topic, put('topic')),
      ...custom(c, type, h),
      { key: 'description', type: 'area', label: 'Beschreibung', value: c.description, save: put('description') },
      ...(c.own ? [{ key: 'private', type: 'check', label: 'Privat, nur für mich sichtbar', value: c.private, hint: 'Zahlungen bleiben in BH Finanzen bei Verträgen, Rechnungsarten, Gegenseiten und in der Bankbuchung sichtbar.', save: put('private') }] : []),
    ];
  }

  return { main, details };
})();
