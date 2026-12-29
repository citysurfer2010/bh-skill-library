'use strict';
/** The field history, newest first. */
window.PropHistory = (() => {
  const { esc, date } = PropUI;
  const value = (d, v) => {
    if (v === '') return 'leer';
    if (d?.type === 'cents') return PropUI.euro(Number(v));
    if (d?.type === 'date') return date(v);
    if (d?.type === 'bool') return v === '1' || v === 'true' ? 'Ja' : 'Nein';
    if (d?.values) return d.values[v] || v;
    return v;
  };
  const time = (iso) => new Date(iso).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Berlin' });

  function html(events, schema) {
    const rows = events.map((e) => {
      const def = schema.objects[e.object];
      const d = def?.fields[e.field];
      const what = e.field === 'notice' ? `${def.label}, Kündigung zum ${e.old_value} ${e.new_value}` : e.kind === 'create' ? `${def.label} ${e.new_value} angelegt` : e.kind === 'calculate' ? `Nebenkosten berechnet: ${PropUI.euro(Number(e.new_value))}`
        : e.field === 'archived_at' ? `${def.label} ${e.new_value ? 'archiviert' : 'wiederhergestellt'}` : `${def.label}, ${d?.label || e.field}: ${value(d, e.old_value)} → ${value(d, e.new_value)}`;
      return `<li class="pr-event"><span>${esc(what)}</span><span class="pr-muted">${esc(`${time(e.at)} · ${e.actor_name}${e.via === 'api' ? ' über Werkzeug' : ''}`)}</span></li>`;
    }).join('');
    return `<section class="pr-box" data-block="history"><h3>Verlauf</h3>${rows ? `<ul class="pr-list">${rows}</ul>` : '<p class="pr-muted">Noch kein Verlauf. Änderungen erscheinen hier.</p>'}</section>`;
  }

  return { html };
})();
