'use strict';
/** The tabs of one unit: facts and related lists. */
window.PropUnit = (() => {
  const { esc, euro, date, number, badge } = PropUI;
  const TABS = { unit: 'Einheit', agreement: 'Mietverhältnis', costs: 'Kosten je Jahr', contracts: 'Verträge', accounts: 'Konten', history: 'Verlauf' };
  const span = (r) => [r.valid_from && `ab ${date(r.valid_from)}`, r.valid_to && `bis ${date(r.valid_to)}`].filter(Boolean).join(' ');

  const facts = (pairs) => `<dl class="pr-facts">${pairs.filter(([, v]) => v).map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;

  function unitTab(d, r, rel) {
    const u = d.unit;
    return `<section class="pr-box"><header class="pr-box-head"><h3>Angaben</h3>${r.button('Ändern', () => rel.edit('unit', u))}</header>
      ${facts([['Gebäude', d.building.title], ['Liegenschaft', d.property.title], ['Art', u.labels.kind], ['Nutzung', u.usage_now_label], ['Lage', u.location], ['Wohnfläche', u.area_sqm && `${number(u.area_sqm)} m²`],
    ['Zimmer', number(u.rooms)], ['MEA', u.mea && `${number(u.mea)}${d.property.mea_total ? ` von ${number(d.property.mea_total)}` : ''}`], ['Nutzernummer Messdienst', u.meter_user_no], ['Kaufdatum', date(u.purchase_date)], ['Kaufpreis', euro(u.purchase_price_cents)]])}
      <p><a class="pr-link" href="/properties/p/${esc(d.building.number)}">Zum Gebäude</a></p></section>
      ${r.block({ title: 'Hausgeld', object: 'charge', rows: d.charges, preset: { unit: u.number }, main: (x) => `${x.labels.kind} ${euro(x.amount_cents)}`, sub: (x) => [span(x), x.reason].filter(Boolean).join(' · ') })}
      ${r.block({ title: 'Grundsteuer', object: 'tax_notice', rows: d.tax_notices, preset: { unit: u.number }, main: (x) => `${euro(x.annual_cents)} je Jahr`, sub: (x) => [span(x), x.notice_date && `Bescheid ${date(x.notice_date)}`, x.document_ref].filter(Boolean).join(' · ') })}
      ${r.block({ title: 'Eigentümer und Rollen', object: 'property_role', rows: d.roles, preset: { unit: u.number }, main: (x) => x.title, sub: (x) => [x.labels.role, x.share_pct && `${number(x.share_pct)} %`, x.unit ? '' : x.building ? 'für das Gebäude' : 'für die Liegenschaft', span(x)].filter(Boolean).join(' · ') })}
      ${r.block({ title: 'Verweise', object: 'link', rows: d.links.filter((x) => x.unit === u.number), preset: { unit: u.number }, main: (x) => x.title, sub: (x) => [x.labels.kind, x.ref].filter(Boolean).join(' · ') })}
      <div data-block="related" data-related></div>`;
  }

  function agreementTab(d, r, rel) {
    const add = r.button('Neues Mietverhältnis', () => PropNew.agreement(d.unit, rel.reload), 'bh-btn-primary');
    return `<div class="pr-actions" data-block="new">${add}</div>${d.agreements.map((a) => `<section class="pr-box" data-block="head ${esc(a.number)}"><header class="pr-box-head"><h3>${esc(a.number)} · ${esc(date(a.start_on))}${a.end_on ? ` bis ${esc(date(a.end_on))}` : ''}</h3>${badge(a.status_label, a.status_label === 'Aktiv' ? 'ok' : '')}${r.button('Ändern', () => rel.edit('agreement', a))}</header>
      ${facts([['Kaution', [euro(a.deposit_cents), a.labels.deposit_kind].filter(Boolean).join(', ')], ['Kaution eingegangen', date(a.deposit_received_on)], ['Kaution ausgezahlt', date(a.deposit_returned_on)], ['Kündigung am', date(a.terminated_on)], ['Versand', a.labels.delivery], ['Nachsendeanschrift', a.forwarding_address], ['Notiz', a.note]])}</section>
      ${r.block({ title: 'Mieter', object: 'agreement_party', rows: a.parties, preset: { agreement: a.number }, main: (x) => x.title, sub: (x) => [x.labels.role, x.contact_ref, span(x)].filter(Boolean).join(' · ') })}
      ${r.block({ title: 'Mietkonditionen', object: 'term', rows: a.terms, preset: { agreement: a.number }, main: (x) => `${x.labels.kind} ${euro(x.amount_cents)}`, sub: (x) => [span(x), x.labels.reason].filter(Boolean).join(' · ') })}
      ${r.block({ title: 'Einheiten', object: 'agreement_unit', rows: a.units, preset: { agreement: a.number }, main: (x) => x.labels.unit, sub: (x) => [x.labels.role, x.unit, span(x)].filter(Boolean).join(' · '), href: (x) => (x.unit === d.unit.number ? '' : `/properties/u/${x.unit}`) })}`).join('') || '<p class="pr-muted">Noch kein Mietverhältnis.</p>'}`;
  }

  function costsTab(d, r, rel) {
    const statements = d.costs.map((s) => `<section class="pr-box" data-block="head ${esc(s.number)}"><header class="pr-box-head"><h3>${esc(s.title)}</h3>${badge(s.labels.status, s.status === 'complete' ? 'ok' : 'warn')}${r.button('Ändern', () => rel.edit('cost_statement', s))}</header>
      ${facts([['Quelle', s.labels.source], ['Summe der Posten', euro(s.sum_cents)], ['davon umlagefähig', euro(s.allocatable_cents)], ['Hausgeld-Soll', euro(s.house_money_due_cents)], ['Beleg', s.document_ref]])}</section>
      ${r.block({ title: 'Kostenposten', object: 'cost_item', rows: s.items, preset: { cost_statement: s.number }, main: (x) => `${x.labels.cost_type} ${euro(x.amount_cents)}`,
    sub: (x) => [x.allocatable ? 'Umlagefähig' : 'Nicht umlagefähig', x.labels.allocation_key, x.heating_part_cents !== null && `davon Heizung ${euro(x.heating_part_cents)}`, x.co2_landlord_cents && `CO2 Vermieter ${euro(x.co2_landlord_cents)}${x.co2_deducted ? ' (Betrag bereits ohne CO2)' : ''}`, x.document_ref].filter(Boolean).join(' · ') })}`).join('');
    const running = d.agreements.filter((a) => !a.draft);
    const picks = running.map((a) => `<button type="button" class="bh-btn" data-calc="${esc(a.number)}">${esc(a.parties.map((p) => p.title).join(', ') || a.number)}</button>`).join('');
    const preview = running.length ? `<div class="pr-actions" data-block="picks">${picks}</div><div data-block="calc" data-calc-host data-first="${esc(running[0].number)}"></div>` : '<p class="pr-muted">Ohne Mietverhältnis keine Vorschau.</p>';
    return `${preview}<div class="pr-actions" data-block="add">${r.button('Hausgeldabrechnung erfassen', () => rel.add('cost_statement', { unit: d.unit.number }))}</div>${statements}`;
  }

  const contractsTab = (d, r) => r.block({ title: 'Verträge an Einheit, Gebäude und Liegenschaft', object: 'contract', rows: d.contracts, preset: { unit: d.unit.number }, main: (x) => x.title,
    sub: (x) => [x.labels.type, x.provider_label || x.provider_ref, x.cost_cents !== null && `${euro(x.cost_cents)} ${x.labels.interval || ''}`, x.next_cancel && `Kündigen bis ${date(x.next_cancel.cancel_by)}`, x.allocatable ? 'Umlagefähig' : ''].filter(Boolean).join(' · ') });

  const accountsTab = (d, r, rel) => `${r.block({ title: 'Zugeordnete Konten', object: 'account_assignment', rows: d.assignments, preset: { unit: d.unit.number }, main: (x) => `${x.labels.purpose}: ${x.labels.bank_account}`,
    sub: (x) => [d.accounts.find((a) => a.number === x.bank_account)?.iban_short, x.agreement ? `Mietverhältnis ${x.agreement}` : x.building ? 'Gebäude' : x.property ? 'Liegenschaft' : '', span(x)].filter(Boolean).join(' · ') })}
    ${r.block({ title: 'Konten', object: 'bank_account', rows: d.accounts, onAdd: () => PropNew.account(d.unit, rel.reload), main: (x) => x.label, sub: (x) => `${x.holder} · ${x.iban}` })}`;

  return { TABS, unitTab, agreementTab, costsTab, contractsTab, accountsTab };
})();
