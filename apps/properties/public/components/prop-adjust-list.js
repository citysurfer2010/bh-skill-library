'use strict';
/** The list „Mietanpassungen“: what is possible, what waits, what is to do. Rows without a number are calculations, not yet entries. */
window.PropLists = window.PropLists || {};
(() => {
  const EMPTY = {
    possible: 'Zurzeit ist keine Anpassung möglich. „Demnächst“ zeigt, was in den nächsten 90 Tagen kommt, „Gesperrt“, was noch fehlt.',
    soon: 'In den nächsten 90 Tagen wird keine weitere Anpassung möglich.',
    waiting: 'Kein Schreiben ist unterwegs.',
    todo: 'Nichts zu erledigen: kein offener Versand, keine abgelehnte oder abgelaufene Anpassung, keine Rückfrage.',
    effective: 'Noch keine Anpassung ist wirksam geworden.',
    blocked: 'Nichts ist gesperrt.',
    all: 'Noch keine Mietanpassungen. Sie entstehen mit den laufenden Mietverhältnissen.',
  };
  // no sum where nothing more is to come (effective) or nothing can be done (blocked)
  const SUMS = { possible: 'Jetzt möglich', soon: 'Demnächst', waiting: 'Wartet auf Antwort', todo: 'Zu erledigen', all: 'Noch offen' };
  const year = (r) => (r.potential_year_cents ? PropUI.euro(r.potential_year_cents) : '');

  PropLists['rent-adjustments'] = {
    one: 'Eintrag', many: 'Einträge', search: 'Mieter, Nummer, Art …', create: 'Anpassung erfassen', rowId: (r) => r.number || `${r.agreement}:${r.type}`,
    href: (r) => PropAdjustUI.rowHref(r), empty: EMPTY.all,
    async fetch({ view, q }) {
      const data = await PropAdjustApi.list({ view: view || 'possible', q });
      return { ...data, summary: { year: data.potential_year_cents, view: data.view } };
    },
    prepare(data) { this.empty = EMPTY[data.view]; },
    totals: (summary) => {
      const label = SUMS[summary?.view];
      return `<div class="ad-listhead">${PropAdjustUI.tabs('list')}${label && summary.year ? `<p class="ad-potential">${label}: <strong>${PropUI.esc(PropUI.euro(summary.year))}</strong> mehr im Jahr</p>` : ''}</div>`;
    },
    columns: () => {
      const { esc, date } = PropUI;
      const who = (r) => r.tenants || r.agreement;
      return [
        { key: 'tenants', label: 'Mieter', width: 170, sortValue: who, render: (r) => PropCell.first(who(r), [r.unit, r.number || r.agreement].filter(Boolean).join(' · '), { amount: PropAdjustUI.change(r),
          lines: [`${r.type_label}${PropAdjustUI.from(r) ? ` · ab ${date(PropAdjustUI.from(r))}` : ''}`, year(r) && `Potenzial im Jahr ${year(r)}`], extra: `${PropAdjustUI.status(r)}${PropAdjustUI.reason(r) ? ` <span class="pr-muted">${esc(PropAdjustUI.reason(r))}</span>` : ''}` }) },
        { key: 'type_label', label: 'Art', width: 170, render: (r) => esc(r.type_label) },
        { key: 'old_cents', label: 'Bisher → neu', width: 200, align: 'right', render: (r) => esc(PropAdjustUI.change(r)) },
        { key: 'effective_on', label: 'Ab wann', width: 105, render: (r) => esc(date(PropAdjustUI.from(r))) },
        { key: 'potential_year_cents', label: 'Potenzial im Jahr', width: 140, align: 'right', render: (r) => esc(year(r)) },
        { key: 'status', label: 'Status', width: 190, render: (r) => `${PropAdjustUI.status(r)}${PropAdjustUI.reason(r) ? `<span class="pr-muted ad-why">${esc(PropAdjustUI.reason(r))}</span>` : ''}` },
      ];
    },
    add: (go) => go('/properties/rent-adjustments?modal=new'),
  };
})();
