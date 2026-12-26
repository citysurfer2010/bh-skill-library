'use strict';
/** „Mietentwicklung“ at the tenancy: the positions over time, what is next, the adjustments with their links. */
window.PropAdjustDev = (() => {
  const KINDS = { cold_rent: 'Kaltmiete', service_advance: 'Betriebskosten', heating_advance: 'Heizkosten', parking: 'Stellplatz', flat_fee: 'Pauschale', other: 'Zuschlag', reduction: 'Minderung' };
  const REASONS = { initial: 'Vertrag', step: 'Staffel', index: 'Index', comparable: 'Vergleichsmiete', modernization: 'Modernisierung', agreement: 'Vereinbarung', after_statement: 'Nach Abrechnung' };

  function box(dev) {
    const { esc, date, euro } = PropUI;
    if (!dev) return `<section class="pr-box" data-block="development"><h3>Mietentwicklung</h3>${PropUI.hint('Gerade nicht lesbar', 'info')}</section>`;
    const history = dev.history.map((t) => `<li class="ad-item"><span><strong>${esc(`${KINDS[t.kind] || t.kind} ${euro(t.amount_cents)}`)}</strong><span class="pr-muted">${esc([`ab ${date(t.valid_from)}`, t.valid_to && `bis ${date(t.valid_to)}`, REASONS[t.reason]].filter(Boolean).join(' · '))}</span></span></li>`).join('');
    const link = (r, text) => `<li class="ad-item"><a class="pr-link" href="${esc(PropAdjustUI.rowHref(r))}">${esc(text)}</a>${PropAdjustUI.status(r)}</li>`;
    const open = dev.next.map((r) => link(r, `${r.type_label}: ${r.possible ? `${PropAdjustUI.change(r)} ab ${date(r.effective_on)}` : r.type === 'step' ? `ab ${date(r.effective_on)}` : 'zurzeit nicht möglich'}`)).join('');
    const made = dev.adjustments.map((r) => link(r, `${r.number} · ${r.type_label} · ${PropAdjustUI.change(r)}`)).join('');
    const part = (title, list) => (list ? `<h4 class="ad-h">${title}</h4><ul class="ad-lines">${list}</ul>` : '');
    return `<section class="pr-box" data-block="development"><h3>Mietentwicklung</h3>${part('Nächster Termin', open)}${part('Anpassungen', made)}${history ? `<details class="pr-more"><summary>Verlauf der Miete (${dev.history.length})</summary><ul class="ad-lines">${history}</ul></details>` : '<p class="pr-muted">Noch keine Miete erfasst.</p>'}</section>`;
  }

  return { box };
})();
