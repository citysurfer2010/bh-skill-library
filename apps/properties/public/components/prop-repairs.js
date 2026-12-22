'use strict';
/** Repair costs: the proposals beside the preview, each accepted or rejected by a person, and the list of all of them. */
window.PropLists = window.PropLists || {};
window.PropRepairs = (() => {
  const { esc, euro, date, badge, hint } = PropUI;
  const tone = { clear: 'ok', risk: 'warn', not_proposed: '' };
  const state = (x) => (x.billed ? badge(`Abgerechnet ${x.billed}`, 'ok') : x.decision ? badge(x.decision.decision === 'accepted' ? 'Übernommen' : 'Abgelehnt', x.decision.decision === 'accepted' ? 'ok' : 'bad') : '');

  function proposal(x, chosen, editable) {
    const what = x.description || 'Reparatur';
    const box = editable && !x.billed ? `<input type="checkbox" data-cost="${esc(x.cost_ref)}" aria-label="${esc(what)}" ${chosen.has(x.cost_ref) ? 'checked' : ''}>` : '';
    return `<li data-proposal><label class="pr-pick">${box}<span class="pr-row-text"><span>${esc(what)}</span>
      <span class="pr-muted">${esc([date(x.done_on), x.supplier_label, x.unit_no, x.document_ref && `Rechnung ${x.document_ref}`].filter(Boolean).join(' · '))}</span></span><span class="pr-num">${esc(euro(x.amount_cents))}</span></label>
      <div>${badge(x.rating_label, tone[x.rating])}${state(x)}</div>${x.gone ? hint(`${x.hint}. Ankreuzen und „Ablehnen“.`, 'blocking') : `<p class="pr-muted">${esc(x.hint.replace(/ €/g, '\u00a0€'))}</p>`}
      ${x.locked.length && !x.billed && !x.gone ? hint(`Nicht übernehmbar: ${x.locked.join(', ')}.`, 'blocking') : ''}
      ${x.decision?.reason ? `<p class="pr-muted">${esc(`Grund: ${x.decision.reason}`)}</p>` : ''}</li>`;
  }

  /** view: the repairs of a preview; chosen: the ticked cost refs */
  function section(view, chosen, editable) {
    if (!view) return '';
    const idle = view.items?.some((x) => chosen.has(x.cost_ref)) ? '' : ' disabled';
    const decide = (decision, label) => `<button type="button" class="bh-btn" data-decide="${decision}"${idle}>${label}</button>`;
    if (view.status !== 'ok') return `<section class="pr-part" data-repairs><h4>Reparaturen</h4>${hint(view.message)}</section>`;
    const earlier = view.earlier_paid.map((e) => `${e.year}: ${euro(e.amount_cents)}`).join(', ');
    // nothing to decide: one quiet line
    if (!view.items.length && !earlier) return '<p class="pr-muted" data-repairs>Keine Reparaturkosten in diesem Zeitraum.</p>';
    return `<section class="pr-part" data-repairs><h4>Reparaturen</h4>
      ${earlier ? hint(`Dieser Mieter hat schon Reparaturen bezahlt (${earlier}).`, 'info') : ''}
      ${view.items.length ? `<ul class="pr-repairs">${view.items.map((x) => proposal(x, chosen, editable)).join('')}</ul>` : '<p class="pr-muted">Keine Reparaturkosten in diesem Zeitraum.</p>'}
      ${editable && view.items.some((x) => !x.billed) ? `<label class="bh-field"><span class="bh-label">Grund (freiwillig)</span><input class="bh-input" data-reason autocomplete="off"></label>
      <div class="pr-actions">${decide('accepted', 'Übernehmen')}${decide('rejected', 'Ablehnen')}</div>` : ''}</section>`;
  }

  const year = (x) => (x.done_on || '').slice(0, 4);
  PropLists.repairs = {
    one: 'Reparatur', many: 'Reparaturen', search: 'Einheit, Anbieter, Beschreibung …', year: true, thisYear: true, rowId: (x) => x.number,
    href: (x) => PropPaths.statement(x.agreement, year(x)),
    empty: 'Keine Reparaturkosten in diesem Jahr. Sie kommen aus BH Vorgänge; oben ein anderes Jahr wählen.',
    totals: (summary, data) => (data.message ? hint(data.message) : ''),
    columns: () => {
      const { first, two } = PropCell;
      return [
        { key: 'description', label: 'Reparatur', width: 220, render: (x) => first(x.description || 'Reparatur', `${date(x.done_on)} · ${x.unit_no}`, { amount: euro(x.amount_cents), lines: [x.supplier_label, x.hint], extra: `${badge(x.rating_label, tone[x.rating])}${state(x)}` }) },
        { key: 'unit_no', label: 'Einheit', width: 90, render: (x) => two(x.unit_no, x.agreement) }, { key: 'supplier_label', label: 'Anbieter', width: 130 },
        { key: 'amount_cents', label: 'Betrag', width: 90, align: 'right', render: (x) => euro(x.amount_cents) },
        { key: 'rating_label', label: 'Einstufung', width: 130, render: (x) => badge(x.rating_label, tone[x.rating]) },
        { key: 'hint', label: 'Hinweis', width: 230, render: (x) => `<span class="pr-wrap">${esc(x.locked.length && !x.billed ? `${x.locked.join(', ')}.` : x.hint)}</span>` },
        { key: 'decision', label: 'Entscheidung', width: 130, render: state, sortValue: (x) => x.decision?.decision || '' },
      ];
    },
  };

  return { section };
})();
