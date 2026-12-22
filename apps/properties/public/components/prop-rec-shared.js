'use strict';
/** Related lists that several pages show the same way. */
window.PropRecords = window.PropRecords || {};
(() => {
  const { euro, date, href } = PropUI;
  const external = (x) => (/^https:\/\//.test(x.ref || '') ? x.ref : '');
  const WEG_PURPOSE = (a) => a.labels.weg_purpose || 'Zweck offen';
  PropRecords.lists = {
    links: (rows, preset) => ({ title: 'Verweise', object: 'link', rows, preset, main: (x) => x.title, sub: (x) => [x.labels.kind, x.ref].filter(Boolean).join(' · '), open: external }),
    meters: (rows, preset) => ({ title: 'Zähler', object: 'meter', rows, preset, main: (x) => `${x.labels.kind} ${x.meter_no}`, href: (x) => href('meter', x.number),
      sub: (x) => [x.status_label, x.room, x.last_reading ? `Stand ${PropUI.number(x.last_reading.value)} am ${date(x.last_reading.read_on)}` : 'Noch nicht abgelesen', x.notices.length && 'Hinweis'].filter(Boolean).join(' · ') }),
    wegAccounts: (rows, preset) => ({ title: 'WEG-Konten', object: 'bank_account', rows, preset: { kind: 'weg', ...preset }, href: (x) => href('bank_account', x.number), main: (x) => `${WEG_PURPOSE(x)} · ${x.label}`,
      sub: (x) => [x.iban, `${x.state_label}, ab ${date(x.valid_from)}${x.valid_to ? ` bis ${date(x.valid_to)}` : ''}`, x.phone_confirmed_on ? `telefonisch bestätigt am ${date(x.phone_confirmed_on)}` : 'nicht telefonisch bestätigt'].join(' · ') }),
    deposits: (rows, more) => ({ title: 'Kautionen', object: 'deposit', rows, main: (x) => `${x.labels.kind} ${x.number}`, amount: (x) => `Bestand ${euro(x.balance_cents)}`,
      sub: (x) => [x.status_label, `Soll ${euro(x.target_cents)}`, `Ist ${euro(x.received_cents)}`].join(' · '), href: (x) => href('deposit', x.number), ...more }),
    // house money carries its amount in its versions and pays to the WEG account of the day
    contracts: (rows, more) => ({ title: 'Verträge', object: 'contract', rows, main: (x) => x.title,
      amount: (x) => (x.subtype === 'house_money' ? (x.monthly_cents === null ? '' : `${euro(x.monthly_cents)} monatlich`) : x.cost_cents === null ? '' : `${euro(x.cost_cents)} ${x.labels.interval || ''}`),
      sub: (x) => [x.labels.type, x.status_label, x.weg_account && `WEG-Konto ${x.weg_account}`, x.next_cancel && `Kündigen bis ${date(x.next_cancel.cancel_by)}`].filter(Boolean).join(' · '), href: (x) => href('contract', x.number), ...more }),
    accounts: (rows, more) => ({ title: 'Konten', object: 'bank_account', rows, main: (x) => x.label, sub: (x) => `${x.holder} · ${x.iban}`, href: (x) => href('bank_account', x.number), ...more }),
    roles: (rows, preset, title) => ({ title, object: 'property_role', rows, preset, main: (x) => x.title,
      sub: (x) => [x.labels.role, x.contact_ref, x.share_pct && `${PropUI.number(x.share_pct)} %`, x.valid_from && `ab ${date(x.valid_from)}`, x.valid_to && `bis ${date(x.valid_to)}`].filter(Boolean).join(' · ') }),
  };
})();
