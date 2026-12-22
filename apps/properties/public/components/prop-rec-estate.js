'use strict';
/** The pages of a unit, a building and a property. */
window.PropRecords = window.PropRecords || {};
(() => {
  const { esc, euro, date, number, badge, facts, link, href, hints, today } = PropUI;
  const span = (r) => [r.valid_from && `ab ${date(r.valid_from)}`, r.valid_to && `bis ${date(r.valid_to)}`].filter(Boolean).join(' ');
  const box = (id, title, pairs) => `<section class="pr-box" data-block="${id}"><h3>${title}</h3>${facts(pairs) || ''}</section>`;
  const address = (b) => `${b.street} ${b.house_no || ''}`.trim();
  const who = (a) => a.parties.map((p) => p.title).join(', ') || a.number;
  const linked = (html) => (html ? { html } : '');
  const lists = () => PropRecords.lists;

  /** The agreement running today, else the next one. */
  function currentAgreement(d) {
    const live = d.agreements.filter((a) => !a.draft && (!a.end_on || a.end_on >= today()));
    return live.find((a) => a.start_on <= today()) || live[live.length - 1] || null;
  }
  const coldRent = (a) => {
    const on = a.start_on > today() ? a.start_on : today();
    return a.terms.filter((t) => t.kind === 'cold_rent' && t.valid_from <= on && (!t.valid_to || t.valid_to >= on)).reduce((s, t) => s + t.amount_cents, 0) || null;
  };

  PropRecords.unit = {
    head(d, r, rel) {
      const u = d.unit; const a = currentAgreement(d);
      return { title: `${d.building.title}, ${u.unit_no}`, status: badge(u.usage_now_label, u.usage_now === 'rented' ? 'ok' : ''),
        trail: `${link('building', d.building.number, d.building.title)} · ${link('property', d.property.number, d.property.title)}`,
        facts: [['Art', u.labels.kind], ['Mieter', linked(a && link('agreement', a.number, who(a)))], ['Kaltmiete', a ? euro(coldRent(a)) : ''], ['Gesamtmiete', a ? euro(a.total_rent_cents) : ''], ['Wohnfläche', u.area_sqm && `${number(u.area_sqm)} m²`], ['Lage', u.location]],
        actions: r.button('Ändern', () => rel.edit('unit', u)) };
    },
    details(d) {
      const u = d.unit;
      const weg = u.kind === 'flat' || u.kind === 'commercial' || d.charges.length ? `<section class="pr-box" data-block="weg" data-weg="${esc(u.number)}"></section>` : '';
      return `${weg}${box('place', 'Lage und Ausstattung', [['Gebäude', { html: link('building', d.building.number, d.building.title) }], ['Liegenschaft', { html: link('property', d.property.number, d.property.title) }], ['Art', u.labels.kind], ['Nutzung', u.usage_now_label],
        ['Lage', u.location], ['Stockwerk', u.floor], ['Wohnfläche', u.area_sqm && `${number(u.area_sqm)} m²`], ['Zimmer', number(u.rooms)], ['Bäder', u.bathrooms], ['Balkon', u.balcony === null ? '' : u.balcony ? 'Ja' : 'Nein'], ['Einbauküche', u.fitted_kitchen === null ? '' : u.fitted_kitchen ? 'Ja' : 'Nein'], ['Kellernummer', u.cellar_no], ['Gehört zu', linked(u.belongs_to && link('unit', u.belongs_to, u.labels.belongs_to))], ['Notiz', u.note]])}
        ${box('buy', 'Eigentum und Kauf', [['MEA', u.mea && `${number(u.mea)}${d.property.mea_total ? ` von ${number(d.property.mea_total)}` : ''}`], ['Rechtsform', u.labels.legal_form], ['Amtsgericht', u.land_register_court], ['Grundbuch von', u.land_register_district], ['Blatt', u.land_register_sheet], ['Übergang Nutzen und Lasten', date(u.purchase_date)], ['Kaufpreis', euro(u.purchase_price_cents)]])}
        ${u.meter_user_no || u.finance_unit_key ? box('keys', 'Kennungen', [['Nutzernummer Messdienst', u.meter_user_no], ['Finanz-Kennung', u.finance_unit_key]]) : ''}`;
    },
    related(d, r, rel) {
      const u = d.unit; const preset = { unit: u.number };
      return `${r.block({ title: 'Mietverhältnisse', object: 'agreement', rows: d.agreements, onAdd: () => PropNew.agreement(u, rel.reload), main: who, amount: (a) => euro(a.total_rent_cents),
        sub: (a) => [a.number, a.status_label, `${date(a.start_on)} bis ${a.end_on ? date(a.end_on) : 'unbefristet'}`].join(' · '), href: (a) => href('agreement', a.number) })}
        ${r.block(lists().deposits(d.deposits, { add: false, empty: 'Noch keine. Kautionen werden am Mietverhältnis angelegt.' }))}
        ${d.parts.length ? r.block({ title: 'Zugehörige Einheiten', rows: d.parts, add: false, main: (x) => `${x.labels.kind} ${x.unit_no}`, sub: (x) => x.number, href: (x) => href('unit', x.number) }) : ''}
        ${r.block({ title: 'Hausgeld', object: 'charge', rows: d.charges, preset, main: (x) => x.labels.kind, amount: (x) => euro(x.amount_cents), sub: (x) => [span(x), x.labels.status || 'Stand offen', x.resolved_on && `beschlossen am ${date(x.resolved_on)}`, x.retro_settled_on && `Differenz erledigt am ${date(x.retro_settled_on)}`, x.reason].filter(Boolean).join(' · ') })}
        ${hints([...d.charges.flatMap((c) => c.notices), ...[...new Set(d.charges.flatMap((c) => (c.retroactive ? [c.retroactive.way] : [])))].map((way) => ({ severity: 'warning', text: `Rückwirkender Beschluss: ${way}` }))])}
        ${r.block({ title: 'Grundsteuer', object: 'tax_notice', rows: d.tax_notices, preset, main: (x) => `Bescheid${x.notice_date ? ` vom ${date(x.notice_date)}` : ''}`, amount: (x) => `${euro(x.annual_cents)} je Jahr`, sub: (x) => [span(x), x.reference_no, x.document_ref].filter(Boolean).join(' · ') })}
        ${r.block(lists().contracts(d.contracts, { preset }))}
        ${r.block(lists().roles(d.roles, preset, 'Eigentümer und Rollen'))}
        ${r.block({ title: 'Zugeordnete Konten', object: 'account_assignment', rows: d.assignments, preset, main: (x) => `${x.labels.purpose}: ${x.labels.bank_account}`,
    sub: (x) => [d.accounts.find((a) => a.number === x.bank_account)?.iban_short, x.agreement ? `Mietverhältnis ${x.agreement}` : x.building ? 'Gebäude' : x.property ? 'Liegenschaft' : '', span(x)].filter(Boolean).join(' · ') })}
        ${r.block(lists().accounts(d.accounts, { onAdd: () => PropNew.account(u, rel.reload) }))}
        ${r.block(lists().meters(d.meters, preset))}
        ${r.block(lists().links(d.links.filter((x) => x.unit === u.number), preset))}
        <div data-block="related" data-related></div>`;
    },
    costs: (d, r, rel) => PropCosts.unit(d, r, rel),
  };

  const units = (d, r, rel, preset) => r.block({ title: 'Einheiten', object: 'unit', rows: d.units, preset, add: !!preset, main: (u) => `${u.labels.kind} ${u.unit_no}`, sub: (u) => [u.number, u.usage_now_label, u.location].filter(Boolean).join(' · '), href: (u) => href('unit', u.number) });

  /** A building or a property: d.record says which. */
  const place = {
    async load(d) {
      return { weg: (await PropApi.list('bank_account', { kind: 'weg', weg_property: d.property.number, limit: 100 })).items };
    },
    head(d, r, rel) {
      const x = d.record; const b = x.object === 'building';
      const count = (u) => d.units.filter((y) => y.usage_now === u).length;
      return { title: x.title, status: badge(b ? 'Gebäude' : 'Liegenschaft'), trail: b ? link('property', d.property.number, d.property.title) : '',
        facts: [b ? ['Anschrift', [address(x), [x.zip, x.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')] : ['WEG', x.weg_name],
          b ? ['Baujahr', x.year_built] : ['Gebäude', d.buildings.length], ['Einheiten', d.units.length], ['Vermietet', count('rented')], ['Leerstand', count('vacant')], ['Verwaltung', d.managers.join(', ')]],
        actions: `${r.button('Verwaltungswechsel', () => PropWeg.change(d, rel.reload))}${r.button('Ändern', () => rel.edit(x.object, x))}` };
    },
    details(d, r) {
      const x = d.record;
      const weg = r.block(lists().wegAccounts(d.more.weg, { weg_property: d.property.number }));
      if (x.object === 'property') return weg + box('about', 'Liegenschaft', [['Name', x.name], ['WEG-Bezeichnung', x.weg_name], ['Liegenschaftsnummer', x.property_no], ['Gesamt-MEA', number(x.mea_total)], ['Notiz', x.note]]);
      return `${weg}${box('about', 'Gebäude', [['Liegenschaft', { html: link('property', d.property.number, d.property.title) }], ['Name', x.name], ['Straße', address(x)], ['Ort', [x.zip, x.city].filter(Boolean).join(' ')], ['Baujahr', x.year_built]])}
        ${box('energy', 'Technik', [['Heizungsart', x.labels.heating_kind], ['Heizung', x.labels.heating_scope], ['Energieausweis', x.labels.energy_certificate_type], ['Effizienzklasse', x.labels.energy_class], ['Kennwert', x.energy_value && `${number(x.energy_value)} kWh/(m²·a)`],
          ['Energieausweis gültig bis', date(x.energy_certificate_until)], ['Denkmalschutz', x.listed === null ? '' : x.listed ? 'Ja' : 'Nein'], ['Notiz', x.note]])}`;
    },
    related(d, r, rel) {
      const x = d.record; const preset = { [x.object]: x.number };
      const own = x.object === 'building' ? units(d, r, rel, preset) : `${r.block({ title: 'Gebäude', object: 'building', rows: d.buildings, preset, main: address, sub: (b) => b.number, href: (b) => href('building', b.number) })}${units(d, r, rel, null)}`;
      return `${own}
        ${r.block({ title: 'Mietverhältnisse', rows: d.agreements, add: false, empty: 'Noch keine. Mietverhältnisse werden an der Einheit angelegt.', main: (a) => `${a.number} · ${date(a.start_on)} bis ${a.end_on ? date(a.end_on) : 'unbefristet'}`, sub: (a) => a.status_label, amount: (a) => euro(a.total_rent_cents), href: (a) => href('agreement', a.number) })}
        ${r.block(lists().contracts(d.contracts, { preset }))}
        ${r.block(lists().roles(d.roles, preset, 'Verwaltung, Dienstleister und Eigentümer'))}
        ${r.block({ title: 'Kontozuordnungen', object: 'account_assignment', rows: d.assignments, preset, main: (a) => `${a.labels.purpose}: ${a.labels.bank_account}`, sub: (a) => d.accounts.find((k) => k.number === a.bank_account)?.iban_short || '' })}
        ${r.block(lists().accounts(d.accounts, { add: false }))}
        ${x.object === 'building' ? r.block(lists().meters(d.meters.filter((m) => m.building === x.number), preset)) : ''}
        ${r.block(lists().links(d.links.filter((l) => l[x.object] === x.number), preset))}`;
    },
  };
  PropRecords.building = place;
  PropRecords.property = place;
})();
