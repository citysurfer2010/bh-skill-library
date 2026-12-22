'use strict';
/** The tab "Nebenkosten" of a unit and of an agreement: the preview of one agreement and what it is computed from. */
window.PropCosts = (() => {
  const { esc, euro, date, badge, facts } = PropUI;
  const names = (parties) => parties.map((p) => p.title).join(', ');

  const picks = (list) => (list.length > 1 ? `<div class="pr-actions" data-block="picks">${list.map((a) => `<button type="button" class="bh-btn" data-calc="${esc(a.number)}">${esc(a.label || a.number)}</button>`).join('')}</div>` : '');
  const preview = (list, year) => (list.length ? `${picks(list)}<div data-block="calc" data-calc-host data-first="${esc(list[0].number)}" data-first-year="${esc(year || '')}"></div>`
    : '<p class="pr-muted" data-block="calc">Ohne Mietverhältnis keine Vorschau. Unter „Verwandt“ ein Mietverhältnis anlegen.</p>');

  function statements(d, r, rel, unit) {
    const blocks = d.costs.map((s) => `<section class="pr-box" data-block="head ${esc(s.number)}"><header class="pr-box-head"><h3>${esc(s.title)}</h3>${badge(s.labels.status, s.status === 'complete' ? 'ok' : 'warn')}${r.button('Ändern', () => rel.edit('cost_statement', s))}</header>
      ${facts([['Quelle', s.labels.source], ['Summe der Posten', euro(s.sum_cents)], ['davon umlagefähig', euro(s.allocatable_cents)], ['Hausgeld-Soll', euro(s.house_money_due_cents)], ['Beschlossen am', date(s.resolved_on)], ['Saldo', euro(s.balance_cents)], ['Beleg', s.document_ref]])}</section>
      ${r.block({ id: `items ${s.number}`, title: 'Kostenposten', object: 'cost_item', rows: s.items, preset: { cost_statement: s.number }, main: (x) => x.labels.cost_type, amount: (x) => euro(x.amount_cents),
    sub: (x) => [x.allocatable ? 'Umlagefähig' : 'Nicht umlagefähig', x.labels.allocation_key, x.total_cents !== null && `Anlage ${euro(x.total_cents)}${x.key_share !== null ? `, Anteil ${PropUI.number(x.key_share)} von ${PropUI.number(x.key_total)}` : ''}`, x.heating_part_cents !== null && `davon Heizung ${euro(x.heating_part_cents)}`, x.co2_landlord_cents && `CO2 Vermieter ${euro(x.co2_landlord_cents)}${x.co2_deducted ? ' (Betrag bereits ohne CO2)' : ''}`, x.document_ref].filter(Boolean).join(' · ') })}`).join('');
    return `<div class="pr-actions" data-block="add">${r.button('Hausgeldabrechnung erfassen', () => rel.add('cost_statement', { unit }))}</div>${blocks}`;
  }

  /** d: the dossier of a unit */
  function unit(d, r, rel) {
    const list = d.agreements.filter((a) => !a.draft).map((a) => ({ number: a.number, label: names(a.parties) || a.number }));
    return `${preview(list)}${statements(d, r, rel, d.unit.number)}`;
  }

  /** d: the dossier of an agreement; year from the address, else last year. */
  function agreement(d, r, rel, ctx) {
    const a = d.record;
    const main = d.agreement_units.find((u) => u.role === 'main' || u.role === 'commercial') || d.agreement_units[0];
    const saved = r.block({ title: 'Gespeicherte Abrechnungen', rows: d.statements, add: false, empty: 'Noch keine. Oben rechnen und „Als Entwurf speichern“.', main: (s) => `${date(s.period_from)} bis ${date(s.period_to)}`,
      sub: (s) => [s.number, `Fassung ${s.revision}`, s.cancel_reason ? 'Storno' : s.labels.status].join(' · '), amount: (s) => (s.cancel_reason ? '' : PropUI.outcome(s.result_cents)),
      href: (s) => `${PropUI.href('agreement', a.number)}?tab=costs&year=${s.period_to.slice(0, 4)}` });
    const unitLink = main ? `<p data-block="unit-costs">Hausgeldabrechnungen stehen an der Einheit: <a class="pr-link" href="${esc(`${PropUI.href('unit', main.unit)}?tab=costs`)}">${esc(main.labels.unit)}</a></p>` : '';
    return `${preview(a.draft ? [] : [{ number: a.number, label: names(d.parties) }], ctx.year)}${saved}${unitLink}`;
  }

  /** The preview lives as long as its block; choosing another tenant or year starts it anew. */
  function calculator(root) {
    const host = root.querySelector('[data-calc-host]');
    if (!host) return;
    const show = (agreement, year) => { host.innerHTML = PropPreview.frame(year || undefined); host.prAgreement = agreement; host.prYear = year; host.prRefresh = PropPreview.mount(host, agreement, year || undefined); mark(); };
    const mark = () => root.querySelectorAll('[data-calc]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.calc === host.prAgreement)));
    root.querySelectorAll('[data-calc]').forEach((b) => { b.onclick = () => show(b.dataset.calc); });
    const year = Number(host.dataset.firstYear) || 0;
    if (host.prRefresh && (!year || year === host.prYear)) { mark(); host.prRefresh(); } else show(host.prAgreement || host.dataset.first, year);
  }

  return { unit, agreement, calculator };
})();
