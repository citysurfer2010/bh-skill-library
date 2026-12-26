'use strict';
/** The list of the tenant accounts, rows in arrears first. „Zuzuordnen“ in the filter row leads to its own page. */
window.PropLists = window.PropLists || {};
(() => {
  const { esc, euro, date } = PropUI;
  const { month, state } = PropLedgerUI;
  const tenants = (r) => r.tenants.join(', ') || r.agreement;
  const saldo = (r) => (!r.setup ? '' : r.balance_cents < 0 ? `${euro(-r.balance_cents)} Guthaben` : euro(r.balance_cents));
  const last = (r) => (r.last_payment ? `${date(r.last_payment.date)} · ${euro(r.last_payment.amount_cents)}` : '');

  PropLists.ledger = {
    one: 'Mieterkonto', many: 'Mieterkonten', search: 'Mieter, Wohnung, Nummer …', create: 'Zahlungen abrufen', rowId: (r) => r.agreement, href: (r) => `/properties/ledger/${r.agreement}`,
    links: { payments: '/properties/ledger/payments' },
    empty: 'Noch keine Mieterkonten. Sie entstehen mit den Mietverhältnissen.',
    async fetch({ view, q }) {
      const data = await PropLedgerApi.list({ view: view || 'all', q });
      const chips = data.views.filter((v) => v.key !== 'notices');
      data.views = [...chips, { key: 'payments', label: 'Zuzuordnen', count: data.summary.unassigned }];
      return data;
    },
    columns: () => [
      { key: 'tenants', label: 'Mieter', width: 170, sortValue: tenants, render: (r) => PropCell.first(tenants(r), r.agreement, { amount: saldo(r),
        lines: [`${r.unit} · ${r.address}`, r.setup && `Miete ${euro(r.rent_cents)}${r.oldest_open_month ? ` · offen seit ${month(r.oldest_open_month)}` : ''}`, last(r) && `Letzte Zahlung ${last(r)}`], extra: state(r.state_label) }) },
      { key: 'unit', label: 'Wohnung', width: 150, render: (r) => PropCell.two(r.unit, r.address) },
      { key: 'rent_cents', label: 'Miete', width: 115, align: 'right', render: (r) => esc(euro(r.rent_cents)) },
      { key: 'balance_cents', label: 'Saldo', width: 140, align: 'right', render: (r) => esc(saldo(r)) },
      { key: 'oldest_open_month', label: 'Offen seit', width: 100, render: (r) => month(r.oldest_open_month) },
      { key: 'last_payment', label: 'Letzte Zahlung', width: 170, render: (r) => esc(last(r)), sortValue: (r) => r.last_payment?.date || '' },
      { key: 'state_label', label: 'Status', width: 170, render: (r) => state(r.state_label) },
    ],
    add: (go) => PropLedgerUI.fetchPayments().then(() => go('/properties/ledger', true)),
  };
})();
