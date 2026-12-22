'use strict';
/** The pages of a contract and of a bank account. */
window.PropRecords = window.PropRecords || {};
(() => {
  const { esc, euro, date, badge, facts, link, href, hints } = PropUI;
  const linked = (html) => (html ? { html } : '');
  const lists = () => PropRecords.lists;
  const box = (id, title, pairs) => `<section class="pr-box" data-block="${id}"><h3>${title}</h3>${facts(pairs)}</section>`;
  const tone = { running: 'ok', terminated: 'warn' };
  const months = (n) => (n || n === 0 ? `${n} ${n === 1 ? 'Monat' : 'Monate'}` : '');
  const place = (d) => (d.unit ? link('unit', d.unit.number, `${d.building.title}, ${d.unit.unit_no}`) : d.building ? link('building', d.building.number, d.building.title) : d.property ? link('property', d.property.number, d.property.title) : '');
  const account = (d) => (d.account ? link('bank_account', d.account.number, d.account.label) : '');

  const wegLink = (w) => (w ? `${link('bank_account', w.number, w.label)} <span class="pr-iban">${esc(w.iban)}</span>` : '');
  const check = (c) => date(c.next_check_on) || c.next_check_label || '';

  /** The server says whether the IBAN (and kind and WEG) are fixed, and why. */
  function editAccount(d, rel) {
    const a = d.record;
    PropForm.open({ object: 'bank_account', record: a, onDone: rel.reload, hide: [...(a.iban_locked ? ['iban'] : []), ...(a.weg_locked ? ['kind', 'weg_property', 'weg_purpose'] : [])],
      extra: a.iban_locked ? { html: `<p class="pr-muted">${esc(`IBAN gesperrt: ${a.iban_lock_reason}`)}</p>`, mount: () => {}, read: () => ({}) } : undefined }).catch((e) => Toast.show(e.message, 'error'));
  }

  PropRecords.contract = {
    /** House money: the WEG account of today. */
    async load(d) {
      const c = d.record;
      return { weg: c.subtype === 'house_money' && c.weg_account ? await PropApi.get('bank_account', c.weg_account) : null };
    },
    head(d, r, rel) {
      const c = d.record; const house = c.subtype === 'house_money';
      const facts_ = house ? [['Monatlich', euro(c.monthly_cents) || 'Kein Beschluss'], ['WEG', c.provider_label], ['Vertreten durch', d.managers.join(', ')],
        ['WEG-Konto', linked(d.more.weg && link('bank_account', d.more.weg.number, d.more.weg.label)) || 'Nicht hinterlegt'], ['Zahlungsart', c.labels.payment_method]]
        : [['Art', c.labels.type], ['Anbieter', c.provider_label || c.provider_ref], ['Kosten', c.cost_cents === null ? '' : `${euro(c.cost_cents)} ${c.labels.interval || ''}`], ['Kündigen bis', c.next_cancel ? date(c.next_cancel.cancel_by) : ''],
          ['Zahlungsart', c.labels.payment_method], ['Nächste Wartung', check(c)]];
      return { title: c.title, status: badge(c.status_label, tone[c.status]), trail: `${esc(c.number)} · ${place(d)}`, facts: facts_, actions: r.button('Ändern', () => rel.edit('contract', c)) };
    },
    details(d, r) {
      const c = d.record; const house = c.subtype === 'house_money';
      const pay = house ? [['WEG', c.provider_label], ['vertreten durch', d.managers.join(', ') || 'Keine Verwaltung erfasst'], ['Monatlich', euro(c.monthly_cents) || 'Kein Beschluss'], ['Je Jahr', euro(c.annual_cents)],
        ['WEG-Konto', linked(wegLink(d.more.weg)) || 'Nicht hinterlegt'], ['Zahlungsart', c.labels.payment_method || 'Nicht erfasst'], ['Von Konto', linked(account(d))]]
        : [['Betrag', euro(c.cost_cents)], ['Turnus', c.labels.interval], ['Je Jahr', euro(c.annual_cents)], ['Zahlungsart', c.labels.payment_method || 'Nicht erfasst'], ['Zahlkonto', linked(account(d))],
          ['Empfängerkonto', linked(d.payee_account && link('bank_account', d.payee_account.number, d.payee_account.label))]];
      return `${box('contract', 'Vertrag', [['Titel', c.title], ['Art', c.labels.type], ['Anbieter', c.provider_label || c.provider_ref], ['Vertragsnummer', c.contract_no], ['Kundennummer', c.customer_no], ['Objektnummer', c.object_no], ['Objekt', linked(place(d))], ['Dokument (DMS)', c.document_ref], ['Notiz', c.note]])}
        ${box('period', 'Laufzeit', [['Beginn', date(c.start_on)], ['Ende', date(c.end_on) || 'Unbefristet'], ['Kündigung am', date(c.terminated_on)], ['Kündigungsfrist', months(c.notice_months)], ['Verlängerung', months(c.renewal_months)], ['Kündigen bis', c.next_cancel ? `${date(c.next_cancel.cancel_by)} zum ${date(c.next_cancel.ends_on)}` : '']])}
        ${box('payment', 'Zahlung', pay)}
        ${house ? '' : box('check', 'Wartung', [['Letzte Wartung', date(c.last_check_on) || 'Noch nie'], ['Wartungsnachweis (DMS)', c.last_check_document_ref], ['Wartung alle', months(c.check_interval_months)], ['Nächste Wartung', check(c)]])}`;
    },
    related(d, r) {
      const one = (title, x, object, main, sub) => (x ? r.block({ title, rows: [x], add: false, main, sub, href: (y) => href(object, y.number) }) : '');
      return `${one('Einheit', d.unit, 'unit', (u) => `${u.labels.kind} ${u.unit_no}`, (u) => u.number)}
        ${one('Gebäude', d.building, 'building', (b) => b.title, (b) => b.number)}
        ${one('Liegenschaft', d.property, 'property', (p) => p.name, (p) => p.number)}
        ${r.block(lists().accounts(d.account ? [d.account] : [], { title: 'Zahlkonto', add: false, empty: 'Keines. Unter „Ändern“ das Zahlkonto wählen.' }))}
        ${r.block({ title: 'Laufende Mietverhältnisse am Objekt', rows: d.agreements, add: false, empty: 'Keine.', main: (a) => `${a.number} · ab ${date(a.start_on)}`, sub: (a) => a.status_label, amount: (a) => euro(a.total_rent_cents), href: (a) => href('agreement', a.number) })}`;
    },
  };

  PropRecords.bank_account = {
    head(d, r, rel) {
      const a = d.record;
      return { title: a.label, status: badge(a.labels.kind || 'Konto'), trail: esc(a.number),
        facts: [['IBAN', a.iban], ['Inhaber', a.holder], ['Institut', a.bank_name], ['Stand', a.kind === 'weg' ? a.state_label : ''], ['Kautionen darauf', d.deposits.length ? euro(d.deposit_balance_cents) : ''], ['Gültig ab', date(a.valid_from)], ['Gültig bis', date(a.valid_to)]],
        actions: `${r.button('IBAN kopieren', () => PropUI.copy(a.iban.replace(/ /g, ''), 'IBAN kopiert'))}${a.kind === 'weg' && !a.phone_confirmed_on ? r.button('Telefonisch bestätigt', () => PropWeg.confirmPhone(a, rel.reload), 'bh-btn-primary') : ''}${a.kind === 'weg' && a.state !== 'ended' ? r.button('Neues Konto ab …', () => PropWeg.successor(a, rel.reload)) : ''}${r.button('Ändern', () => editAccount(d, rel))}` };
    },
    details(d) {
      const a = d.record;
      const weg = a.kind === 'weg';
      const use = weg ? a.labels.weg_purpose : [...new Set(d.assignments.map((z) => z.labels.purpose))].join(', ') || 'Keine Zuordnung';
      return `${hints(a.notices)}${box('account', 'Konto', [['Bezeichnung', a.label], ['Kontoart', a.labels.kind], ['WEG', a.labels.weg_property], ['Verwendung', use], ['Inhaber', a.holder], ['Institut', a.bank_name], ['IBAN', a.iban], ['BIC', a.bic],
        ['Gültig ab', date(a.valid_from) && `${date(a.valid_from)}${a.valid_from_estimated ? ' (geschätzt)' : ''}`], ['Gültig bis', date(a.valid_to)], ['Telefonisch bestätigt', weg ? (a.phone_confirmed_on ? `${date(a.phone_confirmed_on)}${a.phone_confirmed_by ? `, ${a.phone_confirmed_by}` : ''}` : 'Noch nicht') : ''],
        ['Herkunft', a.source_note], ['Nachweis (DMS)', a.document_ref], ['Notiz', a.note]])}`;
    },
    related(d, r) {
      const no = d.record.number;
      const paying = (title, object, rows, main) => (rows.length ? r.block({ title, rows, add: false, main, sub: (x) => [x.number, x.labels.unit, x.labels.status || x.labels.payment_method].filter(Boolean).join(' · '), href: (x) => href('unit', x.unit) }) : '');
      return `${r.block(lists().deposits(d.deposits, { title: 'Kautionen auf diesem Konto', add: false, empty: 'Keine Kaution liegt auf diesem Konto.', amount: (x) => `Hier ${euro(x.balances.filter((b) => b.account === no).reduce((s, b) => s + b.balance_cents, 0))}` }))}
        ${d.deposits.length ? `<p class="pr-sumline" data-block="deposit-sum"><strong>Summe auf diesem Konto</strong><span class="pr-num">${esc(euro(d.deposit_balance_cents))}</span></p>` : ''}
        ${r.block({ title: 'Mietverhältnisse', rows: d.agreements, add: false, main: (a) => `${a.number} · ab ${date(a.start_on)}`, sub: (a) => a.status_label, amount: (a) => euro(a.total_rent_cents), href: (a) => href('agreement', a.number) })}
        ${r.block(lists().contracts(d.contracts, { add: false, empty: 'Kein Vertrag zahlt von diesem Konto.' }))}
        ${paying('Hausgeld', 'charge', d.charges, (x) => `${x.labels.kind} ${euro(x.amount_cents)}`)}
        ${paying('Grundsteuer', 'tax_notice', d.tax_notices, (x) => `${euro(x.annual_cents)} je Jahr`)}
        ${r.block({ title: 'Einheiten', rows: d.units, add: false, main: (u) => `${u.labels.building}, ${u.unit_no}`, sub: (u) => u.number, href: (u) => href('unit', u.number) })}
        ${d.buildings.length ? r.block({ title: 'Gebäude', rows: d.buildings, add: false, main: (b) => b.title, sub: (b) => b.number, href: (b) => href('building', b.number) }) : ''}
        ${d.properties.length ? r.block({ title: 'Liegenschaften', rows: d.properties, add: false, main: (p) => p.name, sub: (p) => p.number, href: (p) => href('property', p.number) }) : ''}
        ${r.block({ title: 'Kontozuordnungen', object: 'account_assignment', rows: d.assignments, preset: { bank_account: no }, main: (z) => z.labels.purpose, sub: (z) => z.labels.agreement || z.labels.unit || z.labels.building || z.labels.property })}`;
    },
  };
})();
