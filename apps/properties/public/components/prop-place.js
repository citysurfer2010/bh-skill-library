'use strict';
/** The view "Gebäude": properties with their buildings, how they are let, who manages them and the rent due. */
window.PropPlace = (() => {
  const { esc, euro, href } = PropUI;
  const address = (b) => [`${b.street} ${b.house_no || ''}`.trim(), [b.zip, b.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');

  function building(b) {
    const units = `${b.units} ${b.units === 1 ? 'Einheit' : 'Einheiten'}`;
    return `<li><a class="pr-row" href="${esc(href('building', b.number))}"><span class="pr-row-text"><span>${esc(address(b))}</span>
      <span class="pr-muted">${esc([units, `${b.rented} vermietet`, `${b.vacant} leer`, b.own_use && `${b.own_use} Eigennutzung`].filter(Boolean).join(' · '))}</span>
      <span class="pr-muted">${esc(b.managers.length ? `Verwaltung: ${b.managers.map((m) => m.name).join(', ')}` : 'Keine Verwaltung erfasst')}</span></span>
      <span class="pr-num"><span>${esc(euro(b.cold_rent_due_cents))}</span><span class="pr-muted">Soll-Kaltmiete</span></span></a></li>`;
  }

  function view(host, data, reload) {
    const r = PropRelated();
    const blocks = data.items.map((p) => `<section class="pr-box"><header class="pr-box-head"><h3><a href="${esc(href('property', p.number))}">${esc(p.name)}</a></h3>
      ${r.button('Gebäude anlegen', () => PropForm.open({ object: 'building', preset: { property: p.number }, onDone: reload }))}</header>
      ${p.buildings.length ? `<ul class="pr-list">${p.buildings.map(building).join('')}</ul>` : '<p class="pr-muted">Noch kein Gebäude. „Gebäude anlegen“ legt das erste an.</p>'}</section>`).join('');
    host.innerHTML = `<div class="pr-grid">${blocks || '<p class="pr-muted">Noch keine Liegenschaft. Zuerst „Neue Liegenschaft“, dann Gebäude und Einheiten.</p>'}</div>`;
    r.bind(host, reload);
  }

  return { view };
})();
