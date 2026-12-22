'use strict';
/** The list views of deposits (with their totals), contracts and accounts. */
window.PropLists = window.PropLists || {};
(() => {
  const { esc, euro, date, badge } = PropUI;
  const tone = { complete: 'ok', settled: 'ok', partial: 'warn', settling: 'warn', open: 'warn', refill: 'warn' };
  const create = (object, go, more = {}) => PropForm.open({ object, onDone: (x) => x && go(PropUI.href(object, x.number)), ...more });

  /** Target, received and balance of the whole view, also per account. */
  function totals(s) {
    const line = (label, x, cls = '') => `<li class="${cls}"><span>${esc(label)}</span><span class="pr-num">${esc(euro(x.target_cents))}</span><span class="pr-num">${esc(euro(x.received_cents))}</span><span class="pr-num">${esc(euro(x.balance_cents))}</span></li>`;
    return `<ul class="pr-totals"><li class="pr-totals-head"><span></span><span class="pr-num">Soll</span><span class="pr-num">Ist</span><span class="pr-num">Bestand</span></li>${line('Summe', s, 'pr-sum')}</ul>${s.guarantee_cents ? `<p class="pr-muted">Dazu Bürgschaften ${esc(euro(s.guarantee_cents))}, nicht im Bestand</p>` : ''}
      <details class="pr-more"><summary>Je Konto (${s.by_account.length})</summary><ul class="pr-totals">${s.by_account.map((a) => line(a.label, a)).join('')}</ul></details>`;
  }

  PropLists.deposits = {
    one: 'Kaution', many: 'Kautionen', object: 'deposit', search: 'Mieter, Einheit, Konto …', create: 'Neue Kaution', rowId: (d) => d.number, href: (d) => PropUI.href('deposit', d.number), totals,
    empty: 'Noch keine Kautionen. Mit „Neue Kaution“ Soll und Konto am Mietverhältnis anlegen.',
    columns: () => {
      const { first, two, money } = PropCell;
      return [
        { key: 'number', label: 'Kaution', width: 84, render: (d) => `<span class="pr-phone">${first(d.tenants || d.number, `${d.number} · ${d.kind_label} · ${d.units_text}`, { amount: euro(d.balance_cents),
          lines: [`Soll ${euro(d.target_cents)} · Ist ${euro(d.received_cents)}`, d.account_label || 'Kein Konto', d.withheld && `Einbehalt ${euro(d.reserved_cents)}`, d.refill_cents && `Aufzufüllen ${euro(d.refill_cents)}`, d.to_return && 'Bürgschaft zurückgeben'], extra: badge(d.status_label, tone[d.status]) })}</span><span class="pr-wide">${two(d.number, d.kind_label)}</span>` },
        { key: 'tenants', label: 'Mieter', width: 130, render: (d) => two(d.tenants, d.units_text) },
        money('target_cents', 'Soll', 76), money('received_cents', 'Ist', 76), money('difference_cents', 'Differenz', 92), money('balance_cents', 'Bestand', 82),
        { key: 'account_label', label: 'Konto', width: 110 },
        { key: 'reserved_cents', label: 'Einbehalt', width: 90, align: 'right', render: (d) => (d.withheld ? euro(d.reserved_cents) : '') },
        { key: 'status_label', label: 'Status', width: 124, render: (d) => `${badge(d.status_label, tone[d.status])}${d.refill_cents ? `<span class="pr-muted">${esc(euro(d.refill_cents))}</span>` : ''}${d.to_return ? badge('Zurückgeben', 'warn') : ''}${d.notices.length ? badge('Hinweis', 'warn') : ''}` },
      ];
    },
    add: async (go) => {
      const { items } = await PropApi.lists('agreements', { view: 'all' });
      const agreement = items.filter((a) => !a.no_deposit).map((a) => ({ value: a.number, label: `${a.tenants || a.number}, ${a.units_text}` }));
      await create('deposit', go, { options: { agreement } });
    },
  };

  PropLists.contracts = {
    one: 'Vertrag', many: 'Verträge', object: 'contract', search: 'Titel, Anbieter, Nummer …', create: 'Neuer Vertrag', rowId: (c) => c.number, href: (c) => PropUI.href('contract', c.number),
    /** The WEG account of house money is named by its number; show which one it is. */
    async prepare(data) {
      const { items } = await PropApi.lists('accounts');
      data.items.forEach((c) => { c.weg_iban = items.find((a) => a.number === c.weg_account)?.iban_short || ''; });
    },
    empty: 'Noch keine Verträge. Mit „Neuer Vertrag“ den ersten anlegen.',
    columns: () => {
      const { first, two } = PropCell;
      const state = { running: 'ok', terminated: 'warn' };
      const house = (c) => c.subtype === 'house_money';
      const cost = (c) => euro(house(c) ? c.monthly_cents : c.cost_cents) || '';
      const turn = (c) => (house(c) ? 'monatlich' : c.interval_label || '');
      const weg = (c) => (house(c) ? (c.weg_iban ? `an WEG-Konto ${c.weg_iban}` : 'WEG-Konto fehlt') : '');
      const check = (c) => date(c.next_check_on) || c.next_check_label || '';
      return [
        { key: 'title', label: 'Vertrag', width: 170, render: (c) => first(c.title, `${c.type_label} · ${c.number}`, { amount: cost(c), lines: [[c.provider, turn(c)].filter(Boolean).join(' · '), c.place.title, weg(c), check(c) && `Wartung: ${check(c)}`, c.next_cancel && `Kündigen bis ${date(c.next_cancel.cancel_by)}`], extra: badge(c.status_label, state[c.status]) }) },
        { key: 'provider', label: 'Anbieter', width: 120 }, { key: 'place', label: 'Objekt', width: 120, render: (c) => esc(c.place.title), sortValue: (c) => c.place.title },
        { key: 'cost_cents', label: 'Kosten', width: 90, align: 'right', render: (c) => two(cost(c), turn(c)) },
        { key: 'next_cancel', label: 'Kündigen bis', width: 112, render: (c) => date(c.next_cancel?.cancel_by), sortValue: (c) => c.next_cancel?.cancel_by || '' },
        { key: 'next_check_on', label: 'Wartung', width: 92, render: check },
        { key: 'payment_method_label', label: 'Zahlung', width: 105, render: (c) => two(c.payment_method_label || '', house(c) ? weg(c) : c.pay_account_iban_short || '') },
        { key: 'status_label', label: 'Status', width: 88, render: (c) => badge(c.status_label, state[c.status]) },
      ];
    },
    add: (go) => create('contract', go),
  };

  PropLists.accounts = {
    one: 'Konto', many: 'Konten', object: 'bank_account', search: 'Bezeichnung, IBAN, Inhaber …', create: 'Neues Konto', rowId: (a) => a.number, href: (a) => PropUI.href('bank_account', a.number),
    empty: 'Noch keine Konten. Mit „Neues Konto“ das erste anlegen.',
    columns: () => {
      const { first, two } = PropCell;
      const use = (a) => (a.kind === 'weg' ? `WEG ${a.labels.weg_purpose || ''}`.trim() : a.purpose_labels.join(', '));
      const valid = (a) => [a.valid_from && `ab ${date(a.valid_from)}`, a.valid_to && `bis ${date(a.valid_to)}`].filter(Boolean).join(' ');
      return [
        { key: 'label', label: 'Konto', width: 170, render: (a) => first(a.label, a.bank_name || a.number, { lines: [a.iban, [a.holder, a.labels.kind, use(a)].filter(Boolean).join(' · '), valid(a)], extra: a.notices.length ? badge('Hinweis', 'warn') : '' }) },
        { key: 'iban', label: 'IBAN', width: 230, render: (a) => `<span class="pr-iban">${esc(a.iban)}</span>` }, { key: 'holder', label: 'Inhaber', width: 100 },
        { key: 'kind', label: 'Art', width: 80, render: (a) => esc(a.labels.kind || '') }, { key: 'purpose_labels', label: 'Verwendung', width: 110, render: (a) => esc(use(a)), sortValue: use },
        { key: 'state_label', label: 'Gültig', width: 115, render: (a) => `${two(a.state_label, valid(a))}${a.notices.length ? badge('Hinweis', 'warn') : ''}`, sortValue: (a) => a.valid_from },
        { key: 'object_count', label: 'Objekte', width: 70, align: 'right' },
      ];
    },
    add: (go) => create('bank_account', go),
  };
})();
