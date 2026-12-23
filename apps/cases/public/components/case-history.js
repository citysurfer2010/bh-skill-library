'use strict';
/** The history in words: who, when, what (old → new). Newest first. */
window.CaseHistory = (() => {
  const esc = (s) => CaseUI.esc(s);
  const NAMES = { status: 'Status', title: 'Titel', description: 'Beschreibung', priority: 'Priorität', waiting_for: 'Wartet auf', next_step: 'Nächster Schritt', topic: 'Thema / Jahr',
    due_on: 'Frist', remind_on: 'Wiedervorlage', private: 'Privat', subtype: 'Unterart', assignee: 'Wer ist dran', type: 'Art', parent: 'Hauptvorgang' };
  const when = (iso) => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  function value(field, v, c, meta) {
    if (!v) return 'Leer';
    const type = meta.types.find((t) => t.key === c.type);
    if (field === 'status') return v === 'cancelled' ? 'Abgebrochen' : type?.statuses.find((s) => s.key === v)?.label || v;
    if (field === 'priority') return meta.priorities[v] || v;
    if (field === 'type') return meta.types.find((t) => t.key === v)?.label || v;
    if (field === 'private') return v === '1' ? 'Ja' : 'Nein';
    // custom fields are logged under their label
    // the label may belong to the type before a change
    if (meta.types.flatMap((t) => t.fields).find((f) => f.label === field)?.kind === 'money' && /^-?\d+$/.test(v)) return `${CaseUI.amount(Number(v))} €`;
    return CaseUI.date(v) || v;
  }

  function text(e, c, meta) {
    if (e.kind === 'created') return 'Angelegt';
    if (e.kind === 'hidden') return 'Eintrag zu einem privaten Vorgang';
    if (['comment', 'cost', 'payment', 'letter'].includes(e.kind)) return e.text;
    if (e.kind === 'task') return `Aktion ${e.new_value.toLowerCase()}: ${e.text}`;
    if (e.kind === 'child') return `Untervorgang ${e.new_value} angelegt: ${e.text}`;
    if (e.kind === 'check') return `Unterlage ${e.field}: ${e.new_value}`;
    if (e.kind === 'link') return `${meta.link_kinds[e.field] || e.field} verknüpft: ${e.new_value}`;
    if (e.kind === 'unlink') return `${meta.link_kinds[e.field] || e.field} entfernt: ${e.old_value}`;
    if (e.field === 'description') return 'Beschreibung geändert';
    const change = `${NAMES[e.field] || e.field}: ${value(e.field, e.old_value, c, meta)} → ${value(e.field, e.new_value, c, meta)}`;
    return e.text ? `${change} (${e.text})` : change;
  }

  const html = (c, meta) => [...c.events].reverse().map((e) => `<li class="cs-event${e.kind === 'comment' ? ' is-comment' : ''}"><span class="cs-muted">${esc(when(e.at))} · ${esc(e.actor_name)}${e.via === 'api' ? ' · über Werkzeug' : e.via === 'mail' ? ' · automatisch aus E-Mail' : ''}${e.kind === 'comment' ? ' · Interne Notiz' : ''}</span><span>${esc(text(e, c, meta))}</span></li>`).join('');

  return { html };
})();
