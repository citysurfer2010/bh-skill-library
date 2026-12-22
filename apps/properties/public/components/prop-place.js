'use strict';
/** The buildings view and the side panel of a building or property with its related lists. */
window.PropPlace = (() => {
  const { esc, euro, date } = PropUI;
  const address = (b) => [`${b.street} ${b.house_no || ''}`.trim(), [b.zip, b.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');

  function view(host, data, reload) {
    const r = PropRelated();
    const blocks = data.items.map((p) => `<section class="pr-box"><header class="pr-box-head"><h3><a href="/properties/p/${esc(p.number)}">${esc(p.name)}</a></h3>
      ${r.button('Gebäude anlegen', () => PropForm.open({ object: 'building', preset: { property: p.number }, onDone: reload }))}</header>
      <ul class="pr-list">${p.buildings.map((b) => `<li><a class="pr-row" href="/properties/p/${esc(b.number)}"><span class="pr-row-text"><span>${esc(address(b))}</span><span class="pr-muted">${esc(`${b.number} · ${b.units} ${b.units === 1 ? 'Einheit' : 'Einheiten'}`)}</span></span></a></li>`).join('')}</ul></section>`).join('');
    host.innerHTML = `<div class="pr-grid">${blocks || '<p class="pr-muted">Noch keine Liegenschaft. Zuerst eine Liegenschaft anlegen, dann Gebäude und Einheiten.</p>'}</div>`;
    r.bind(host, reload);
  }

  /** The panel: ref is B-… (building) or P-… (property). Only changed blocks are replaced after a save. */
  async function panel(root, ref, ctx) {
    const [d, schema] = await Promise.all([PropApi.place(ref), PropForm.load()]);
    if (!ctx.alive()) return;
    ctx.onData(d);
    const isBuilding = d.record.object === 'building';
    const preset = { [d.record.object]: d.record.number };
    const reload = async () => { await panel(root, ref, ctx); await ctx.onChange(); };
    const r = PropRelated();
    const x = d.record;
    const head = r.button('Ändern', () => PropForm.open({ object: x.object, record: x, onDone: reload }));
    const about = isBuilding ? [address(x), x.year_built && `Baujahr ${x.year_built}`] : [x.weg_name, x.property_no && `Liegenschaftsnummer ${x.property_no}`, x.mea_total && `Gesamt-MEA ${PropUI.number(x.mea_total)}`, x.note];
    const parts = `<section class="pr-box"><header class="pr-box-head"><h3>${isBuilding ? 'Gebäude' : 'Liegenschaft'}</h3>${head}</header><p>${esc(about.filter(Boolean).join(' · '))}</p>
      ${isBuilding ? `<p><a class="pr-link" href="/properties/p/${esc(d.property.number)}">Zur Liegenschaft ${esc(d.property.title)}</a></p>` : ''}</section>
      ${isBuilding ? r.block({ title: 'Einheiten', object: 'unit', rows: d.units, preset: { building: x.number }, main: (u) => `${u.labels.kind} ${u.unit_no}`, sub: (u) => [u.number, u.labels.usage, u.location].filter(Boolean).join(' · '), href: (u) => `/properties/u/${u.number}` })
    : r.block({ title: 'Gebäude', object: 'building', rows: d.buildings, preset: { property: x.number }, main: address, sub: (b) => b.number, href: (b) => `/properties/p/${b.number}` })}
      ${r.block({ title: 'Verwaltung, Dienstleister und Eigentümer', object: 'property_role', rows: d.roles, preset, main: (p) => p.title, sub: (p) => [p.labels.role, p.contact_ref, p.share_pct && `${p.share_pct} %`, p.valid_from && `ab ${date(p.valid_from)}`].filter(Boolean).join(' · ') })}
      ${r.block({ title: 'Verträge', object: 'contract', rows: d.contracts, preset, main: (c) => c.title, sub: (c) => [c.labels.type, c.cost_cents !== null && `${euro(c.cost_cents)} ${c.labels.interval || ''}`, c.next_cancel && `Kündigen bis ${date(c.next_cancel.cancel_by)}`].filter(Boolean).join(' · ') })}
      ${r.block({ title: 'Kontozuordnungen', object: 'account_assignment', rows: d.assignments, preset, main: (a) => `${a.labels.purpose}: ${a.labels.bank_account}`, sub: (a) => d.accounts.find((k) => k.number === a.bank_account)?.iban_short || '' })}
      ${PropHistory.html(d.events, schema)}`;
    if (!root.querySelector('[data-body]')) root.innerHTML = '<div class="pr-body" data-body></div>';
    const host = root.querySelector('[data-body]');
    PropPatch(host, parts);
    r.bind(host, reload);
  }

  return { view, panel };
})();
