'use strict';
/** The tab "Nebenkosten": the years of an agreement, each opening the statement dialog; at a unit also its house money statements. */
window.PropCosts = (() => {
  const { esc, euro, date, badge, facts } = PropUI;
  const names = (parties) => parties.map((p) => p.title).join(', ');
  const YEARS = 10;

  /** Every year of the tenancy up to now, newest first; a stored statement stands in place of its year. */
  function yearList(a, statements) {
    const now = Number(PropUI.today().slice(0, 4));
    const last = Math.min(now, a.end_on ? Number(a.end_on.slice(0, 4)) : now);
    const years = new Set(statements.map((s) => Number(s.period_to.slice(0, 4))));
    for (let y = last; y >= Math.max(Number(a.start_on.slice(0, 4)), last - YEARS + 1); y -= 1) years.add(y);
    const replaced = (s) => statements.some((n) => n.status === 'released' && n.revision > s.revision && n.period_from === s.period_from && n.period_to === s.period_to && n.repairs_only === s.repairs_only);
    const row = (number, title, sub, amount = '') => `<li><a class="pr-row" href="${esc(PropPaths.statement(number))}"><span class="pr-row-text"><span>${esc(title)}</span><span class="pr-muted">${esc(sub)}</span></span><span class="pr-num">${esc(amount)}</span></a></li>`;
    return [...years].sort((x, y) => y - x).map((year) => {
      const stored = statements.filter((s) => Number(s.period_to.slice(0, 4)) === year);
      if (!stored.length) return row(`${a.number}/${year}`, `Abrechnung ${year}`, year === now ? 'Jahr läuft noch, nicht gespeichert' : 'Noch nicht gespeichert');
      return stored.map((s) => row(s.number, `${date(s.period_from)} bis ${date(s.period_to)}`,
        [s.number, `Fassung ${s.revision}`, s.cancel_reason ? 'Storno' : replaced(s) ? 'Ersetzt' : s.labels.status, s.repairs_only && 'Nur Reparaturen'].filter(Boolean).join(' · '), s.cancel_reason ? '' : PropUI.outcome(s.result_cents))).join('');
    }).join('');
  }

  const overview = (title, a, statements) => `<section class="pr-box" data-block="years ${esc(a.number)}"><h3>${esc(title)}</h3><ul class="pr-list">${yearList(a, statements)}</ul></section>`;

  function statements(d, r, rel, unit) {
    const blocks = d.costs.map((s) => `<section class="pr-box" data-block="head ${esc(s.number)}"><header class="pr-box-head"><h3>${esc(s.title)}</h3>${badge(s.labels.status, s.status === 'complete' ? 'ok' : 'warn')}${r.button('Ändern', () => rel.edit('cost_statement', s))}</header>
      ${facts([['Quelle', s.labels.source], ['Summe der Posten', euro(s.sum_cents)], ['davon umlagefähig', euro(s.allocatable_cents)], ['Hausgeld-Soll', euro(s.house_money_due_cents)], ['Beschlossen am', date(s.resolved_on)], ['Saldo', euro(s.balance_cents)], ['Beleg', s.document_ref]])}</section>
      ${r.block({ id: `items ${s.number}`, title: 'Kostenposten', object: 'cost_item', rows: s.items, preset: { cost_statement: s.number }, main: (x) => x.labels.cost_type, amount: (x) => euro(x.amount_cents),
    sub: (x) => [x.allocatable ? 'Umlagefähig' : 'Nicht umlagefähig', x.labels.allocation_key, x.total_cents !== null && `Anlage ${euro(x.total_cents)}${x.key_share !== null ? `, Anteil ${PropUI.number(x.key_share)} von ${PropUI.number(x.key_total)}` : ''}`, x.heating_part_cents !== null && `davon Heizung ${euro(x.heating_part_cents)}`, x.co2_landlord_cents && `CO2 Vermieter ${euro(x.co2_landlord_cents)}${x.co2_deducted ? ' (Betrag bereits ohne CO2)' : ''}`, x.document_ref].filter(Boolean).join(' · ') })}`).join('');
    return `<div class="pr-actions" data-block="add">${r.button('Hausgeldabrechnung erfassen', () => rel.add('cost_statement', { unit }))}</div>${blocks}`;
  }

  /** d: the dossier of a unit */
  function unit(d, r, rel) {
    const list = d.agreements.filter((a) => !a.draft);
    const years = list.length ? list.map((a) => overview(`Nebenkosten ${names(a.parties) || a.number}`, a, a.statements)).join('')
      : '<p class="pr-muted" data-block="calc">Ohne Mietverhältnis keine Abrechnung. Unter „Verwandt“ ein Mietverhältnis anlegen.</p>';
    return `${years}${statements(d, r, rel, d.unit.number)}`;
  }

  /** d: the dossier of an agreement */
  function agreement(d) {
    const a = d.record;
    const main = d.agreement_units.find((u) => u.role === 'main' || u.role === 'commercial') || d.agreement_units[0];
    const years = a.draft ? '<p class="pr-muted" data-block="calc">Ein Entwurf eines Mietverhältnisses wird nicht abgerechnet.</p>' : overview('Abrechnungen nach Jahren', a, d.statements);
    const unitLink = main ? `<p data-block="unit-costs">Hausgeldabrechnungen stehen an der Einheit: <a class="pr-link" href="${esc(`${PropUI.href('unit', main.unit)}?tab=costs`)}">${esc(main.labels.unit)}</a></p>` : '';
    return `${years}${unitLink}`;
  }

  return { unit, agreement };
})();
