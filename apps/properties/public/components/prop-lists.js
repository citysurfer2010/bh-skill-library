'use strict';
/**
 * The list views: columns, what stands in the first cell on the phone, the empty state and the way to add an entry.
 * Views and counters come from the server (/api/lists/<name>).
 */
window.PropLists = window.PropLists || {};
window.PropCell = (() => {
  const { esc, euro } = PropUI;
  /** First cell: name and second line; on the phone the key amount beside it and more lines below. */
  const first = (title, sub, { amount = '', lines = [], extra = '' } = {}) => `<span class="pr-line"><strong>${esc(title)}</strong>${amount ? `<span class="pr-num pr-phone">${esc(amount)}</span>` : ''}</span>
    <span class="pr-muted">${esc(sub)}</span>${lines.filter(Boolean).map((l) => `<span class="pr-muted pr-phone">${esc(l)}</span>`).join('')}${extra ? `<span class="pr-phone">${extra}</span>` : ''}`;
  const two = (title, sub) => `<span>${esc(title)}</span><span class="pr-muted">${esc(sub)}</span>`;
  const money = (key, label, width = 90) => ({ key, label, width, align: 'right', render: (x) => euro(x[key]) });
  return { first, two, money };
})();

(() => {
  const { euro, date, badge } = PropUI;
  const { first, money } = PropCell;
  const gaps = (u) => u.gaps.map((g) => badge(g, 'warn')).join(' ');
  const status = { Aktiv: 'ok', Gekündigt: 'warn', Entwurf: 'warn' };

  PropLists.units = {
    one: 'Einheit', many: 'Einheiten', object: 'unit', search: 'Anschrift, Nummer, Mieter …', create: 'Neue Einheit', rowId: (u) => u.number, href: (u) => PropUI.href('unit', u.number),
    empty: 'Noch keine Einheiten. Mit „Neue Einheit“ die erste anlegen; vorher braucht es Liegenschaft und Gebäude.',
    columns: () => [
      { key: 'unit_no', label: 'Einheit', width: 200, sortValue: (u) => `${u.address} ${u.unit_no}`, render: (u) => first(`${u.address}, ${u.unit_no}`, [u.labels.kind, u.labels.usage, u.city].filter(Boolean).join(' · '),
        { amount: euro(u.cold_rent_cents), lines: [[u.tenants, u.advance_cents !== null && `VZ ${euro(u.advance_cents)}`, u.house_money_cents !== null && `Hausgeld ${euro(u.house_money_cents)}`, u.end_on && `bis ${date(u.end_on)}`].filter(Boolean).join(' · ')], extra: gaps(u) }) },
      { key: 'tenants', label: 'Mieter', width: 140 }, money('cold_rent_cents', 'Kaltmiete'), money('advance_cents', 'Vorausz.'), money('house_money_cents', 'Hausgeld'),
      { key: 'end_on', label: 'Ende', width: 90, render: (u) => date(u.end_on) }, { key: 'gaps', label: 'Lücken', width: 190, render: gaps, sortValue: (u) => u.gaps.length },
    ],
    add: (go) => PropForm.open({ object: 'unit', onDone: (u) => u && go(PropUI.href('unit', u.number)) }),
  };

  const deposit = (a) => (a.no_deposit ? 'Keine' : a.deposit_target_cents === null ? '' : euro(a.deposit_target_cents));
  PropLists.agreements = {
    one: 'Mietverhältnis', many: 'Mietverhältnisse', object: 'agreement', search: 'Mieter, Einheit, Nummer …', create: 'Neues Mietverhältnis', rowId: (a) => a.number, href: (a) => PropUI.href('agreement', a.number),
    empty: 'Noch keine Mietverhältnisse. Mit „Neues Mietverhältnis“ das erste anlegen.',
    columns: () => [
      { key: 'tenants', label: 'Mieter', width: 130, render: (a) => first(a.tenants || a.number, `${a.number}`, { amount: euro(a.total_rent_cents), lines: [`${a.units_text} · ${a.address}`, `${date(a.start_on)} bis ${a.end_on ? date(a.end_on) : 'unbefristet'}`], extra: badge(a.status_label, status[a.status_label]) }) },
      { key: 'units_text', label: 'Einheiten', width: 90, render: (a) => PropCell.two(a.units_text, a.address) },
      { key: 'start_on', label: 'Beginn', width: 76, render: (a) => date(a.start_on) }, { key: 'end_on', label: 'Ende', width: 76, render: (a) => date(a.end_on) },
      { key: 'status_label', label: 'Status', width: 72, render: (a) => badge(a.status_label, status[a.status_label]) },
      money('cold_rent_cents', 'Kalt', 68), money('advance_cents', 'Vorausz.', 80), money('total_rent_cents', 'Gesamt', 76),
      { key: 'deposit_target_cents', label: 'Kaution', width: 84, align: 'right', render: (a) => PropCell.two(deposit(a), a.deposit_received_cents === null ? '' : `Ist ${euro(a.deposit_received_cents)}`) },
      { key: 'last_rent_change_on', label: 'Änderung', width: 84, render: (a) => date(a.last_rent_change_on) },
    ],
    add: (go) => PropNew.agreement(null, (saved) => saved && go(PropUI.href('agreement', saved.number))),
  };

  const tone = { released: 'ok', ready: 'ok', draft: 'warn', missing: 'warn' };
  const open = (s) => [...s.reasons, ...s.notes].join(' ');
  const part = (s) => (s.open_part ? badge('Teil offen', 'warn') : '');
  PropLists.statements = {
    one: 'Abrechnung', many: 'Abrechnungen', search: 'Mieter, Einheit …', year: true, rowId: (s) => s.number, href: (s) => (s.statement ? PropPaths.statement(s.statement) : PropPaths.statement(s.agreement, s.year)),
    empty: 'Für dieses Jahr gibt es kein laufendes Mietverhältnis. Oben ein anderes Jahr wählen.',
    columns: () => [
      { key: 'tenants', label: 'Mietverhältnis', width: 180, render: (s) => first(s.tenants || s.agreement, `${s.units_text} · ${s.address}`, { amount: s.result_cents === null ? '' : euro(Math.abs(s.result_cents)), lines: [`${date(s.period_from)} bis ${date(s.period_to)} · Frist ${date(s.deadline)}`, open(s), PropUI.outcome(s.result_cents)], extra: `${badge(s.state_label, tone[s.state])}${part(s)}${s.overdue ? badge('Überfällig', 'bad') : ''}` }) },
      { key: 'period_from', label: 'Zeitraum', width: 170, render: (s) => `${date(s.period_from)} bis ${date(s.period_to)}` },
      { key: 'state_label', label: 'Stand', width: 130, render: (s) => `${badge(s.state_label, tone[s.state])} ${part(s)}` },
      { key: 'reasons', label: 'Offen', width: 210, render: (s) => `<span class="pr-wrap">${PropUI.esc(open(s))}</span>`, sortValue: open },
      { key: 'result_cents', label: 'Ergebnis', width: 140, align: 'right', render: (s) => PropUI.outcome(s.result_cents) },
      { key: 'deadline', label: 'Frist', width: 90, render: (s) => `${date(s.deadline)}${s.overdue ? ` ${badge('Überfällig', 'bad')}` : ''}` },
    ],
  };
})();
