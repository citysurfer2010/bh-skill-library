'use strict';
/** The card of a case: title, type, flat, who, due date, progress of the sub cases. */
window.CaseCard = (() => {
  const esc = (s) => CaseUI.esc(s);
  function html(c, { from }) {
    const flags = [c.priority === 'urgent' ? 'Dringend' : c.priority === 'high' ? 'Priorität hoch' : '', c.private ? 'Privat' : ''].filter(Boolean);
    const facts = [c.units.map((u) => u.label).join(', '), c.assignee && `Dran: ${c.assignee}`, c.phase === 'waiting' && c.waiting_for && `Wartet auf: ${c.waiting_for}`].filter(Boolean);
    const sub = c.progress ? `${CaseUI.progress(c)}${c.next_due ? ` · nächste Frist ${CaseUI.date(c.next_due)}` : ''}` : '';
    return `<article class="cs-card" data-number="${esc(c.number)}" draggable="true">
      <div class="cs-card-type">${CaseUI.icon(c.icon)}<span>${esc([c.type_label, c.subtype_label].filter(Boolean).join(' · '))}</span><span class="cs-card-state">${esc(c.status_label)}</span></div>
      <a class="cs-card-title" href="/cases/c/${esc(c.number)}?from=${esc(from)}">${esc(c.title)}</a>
      ${c.parent ? `<div class="cs-muted">zu ${esc(c.parent.title)}</div>` : ''}
      ${facts.length ? `<div class="cs-muted">${facts.map(esc).join(' · ')}</div>` : ''}
      ${sub ? `<div class="cs-muted">${esc(sub)}</div>` : ''}
      <div class="cs-card-foot">${c.new_reply ? '<span class="cs-due is-new">Neue Antwort</span>' : ''}${CaseUI.dueBadge(c)}${c.cost_cents ? `<span class="cs-flag">${esc(CaseUI.euro(c.cost_cents))}</span>` : ''}${CaseUI.remind(c) ? '<span class="cs-due is-soon">Wiedervorlage</span>' : ''}${flags.map((f) => `<span class="cs-flag">${esc(f)}</span>`).join('')}</div>
      <div class="cs-card-status" data-status="${esc(c.number)}"></div>
    </article>`;
  }

  /** Phone and touch: the status of a card is chosen, not dragged. */
  function mountStatus(root, items, meta, onPick) {
    root.querySelectorAll('[data-status]').forEach((host) => {
      const c = items.find((x) => x.number === host.dataset.status);
      const type = meta.types.find((t) => t.key === c.type);
      const options = [...type.statuses, { key: 'cancelled', label: 'Abgebrochen' }].map((s) => ({ value: s.key, label: s.label }));
      BHSelectCore.create(host, { value: c.status, options, label: `Status von ${c.title}`, onChange: (v) => onPick(c, { status: v }) });
    });
  }

  return { html, mountStatus };
})();
