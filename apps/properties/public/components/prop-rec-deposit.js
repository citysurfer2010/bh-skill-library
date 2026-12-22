'use strict';
/** The page of a deposit: target, received and balance; the movements with the running balance; what is held back. */
window.PropRecords = window.PropRecords || {};
(() => {
  const { esc, euro, date, badge, facts, link, href, hints, today } = PropUI;
  const linked = (html) => (html ? { html } : '');
  const tone = { complete: 'ok', settled: 'ok', partial: 'warn', settling: 'warn', open: 'warn', refill: 'warn' };
  const IN = ['payment', 'interest', 'guarantee_in'];
  const OUT = ['refund', 'offset', 'guarantee_out', 'guarantee_call'];
  const ended = (a) => !!a.end_on && a.end_on < today();
  const due = (x, a) => x.kind !== 'guarantee' && ended(a) && x.payable_cents > 0;
  const fail = (e) => Toast.show(e.message, 'error');

  function movements(d, r, rel) {
    const name = (no) => d.accounts.find((a) => a.number === no)?.label || no;
    const rows = d.movements.map((m) => {
      const change = (m.reverses ? -1 : 1) * (IN.includes(m.kind) ? 1 : OUT.includes(m.kind) ? -1 : 0) * m.amount_cents;
      const way = [m.from_account && `von ${name(m.from_account)}`, m.to_account && `auf ${name(m.to_account)}`].filter(Boolean).join(' ');
      const state = m.reversed ? `Storniert durch ${m.reversed_by}` : m.reverses ? `Storno zu ${m.reverses}` : '';
      const amount = change ? `${change > 0 ? '+' : '−'} ${euro(Math.abs(change))}` : euro(m.amount_cents);
      const left = m.balance_after_cents === null ? '' : `<span class="pr-muted">Bestand ${esc(euro(m.balance_after_cents))}</span>`;
      return `<li class="${m.reversed || m.reverses ? 'is-void' : ''}"><span class="pr-row-text"><span>${esc(m.labels.kind)}</span><span class="pr-muted">${esc([date(m.booked_on), way, m.claim, m.payment_ref, m.note, m.number].filter(Boolean).join(' · '))}</span>${state ? `<span class="pr-muted">${esc(state)}</span>` : ''}</span>
        <span class="pr-num"><span>${esc(amount)}</span>${left}</span>${!m.reversed && !m.reverses ? r.button('Storno', () => PropMovement.reverse(m, rel.reload)) : ''}</li>`;
    }).join('');
    return `<section class="pr-box" data-block="movements"><h3>Bewegungen <span class="pr-count">${d.movements.length}</span></h3>
      ${rows ? `<ul class="pr-list pr-ledger">${rows}</ul>` : `<p class="pr-muted">Noch nichts gebucht. „${d.record.kind === 'guarantee' ? 'Bürgschaft erhalten' : 'Einzahlung'}“ bucht den ersten Eingang.</p>`}</section>`;
  }

  function actions(d, r, rel) {
    const book = (kind, label, cls) => r.button(label, () => PropMovement.open(kind, d, rel.reload).catch(fail), cls);
    const claim = r.button('Einbehalt', () => PropForm.open({ object: 'deposit_claim', preset: { deposit: d.record.number }, onDone: rel.reload }).catch(fail));
    const edit = r.button('Ändern', () => rel.edit('deposit', d.record));
    if (d.record.kind === 'guarantee') return `${book('guarantee_in', 'Bürgschaft erhalten', 'bh-btn-primary')}${book('guarantee_out', 'Zurückgegeben')}${book('guarantee_call', 'In Anspruch genommen')}${claim}${edit}`;
    return `${book('payment', 'Einzahlung', 'bh-btn-primary')}${book('transfer', 'Umbuchung')}${book('refund', 'Rückzahlung')}${claim}
      <details class="pr-menu"><summary class="bh-btn">Weitere</summary><div>${book('interest', 'Zinsen')}${book('offset', 'Verrechnung')}</div></details>${edit}`;
  }

  /** A settlement holds what was true on its day; it is never changed, only reversed. */
  function settlements(d, r, rel) {
    const AMOUNTS = [['balance_cents', 'Guthaben'], ['arrears_cents', 'Rückstand'], ['damage_cents', 'Schäden'], ['utility_cents', 'Nebenkosten-Einbehalt'], ['other_cents', 'Sonstiges'], ['payout_cents', 'Auszahlung'], ['back_claim_cents', 'Nachforderung']];
    const rows = d.settlements.map((s) => `<li><span class="pr-row-text"><span>${esc(`Abrechnung vom ${date(s.settled_on)}`)}${s.reverses ? ' (Storno)' : ''}</span>
      <span class="pr-muted">${esc(AMOUNTS.filter(([k]) => s[k]).map(([k, label]) => `${label} ${euro(s[k])}`).join(' · ') || 'Ohne Beträge')}</span>
      <span class="pr-muted">${esc([s.number, s.document_ref, s.note, s.reversed && `Storniert durch ${s.reversed_by}`].filter(Boolean).join(' · '))}</span></span>
      ${!s.reversed && !s.reverses ? r.button('Storno', () => reverseSettlement(s, rel.reload)) : ''}</li>`).join('');
    const add = r.button('Abrechnen', () => PropForm.open({ object: 'deposit_settlement', title: 'Kaution abrechnen', submitLabel: 'Abrechnen', preset: { deposit: d.record.number }, hide: ['reverses'], initial: { settled_on: today() }, onDone: rel.reload }).catch(fail));
    return `<section class="pr-box" data-block="settlements"><header class="pr-box-head"><h3>Kautionsabrechnungen <span class="pr-count">${d.settlements.length}</span></h3>${add}</header>
      ${rows ? `<ul class="pr-list">${rows}</ul>` : '<p class="pr-muted">Noch keine. „Abrechnen“ hält Guthaben, Einbehalte und Auszahlung mit Datum fest.</p>'}</section>`;
  }

  function reverseSettlement(s, reload) {
    BHModal.open({ title: 'Kautionsabrechnung stornieren', danger: true, submitLabel: 'Stornieren',
      body: `<p>${esc(`Die Abrechnung ${s.number} vom ${date(s.settled_on)} stornieren? Sie bleibt lesbar.`)}</p><label class="bh-field" data-field="note"><span class="bh-label bh-label-required">Grund</span><textarea class="bh-input" name="note" rows="3" maxlength="2000"></textarea></label>`,
      onSubmit: async (form) => { await PropApi.reverseSettlement(s.number, { note: form.elements.note.value.trim() }); Toast.show('Storniert', 'success'); await reload(); } });
  }

  PropRecords.deposit = {
    head(d, r, rel) {
      const x = d.record; const a = d.agreement;
      const tenants = d.parties.map((p) => p.title).join(', ');
      const accounts = x.balances.filter((b) => b.account).map((b) => link('bank_account', b.account, b.label)).join(', ');
      const planned = x.bank_account ? link('bank_account', x.bank_account, x.labels.bank_account) : '';
      return { title: `${x.labels.kind} ${x.number}`, status: badge(x.status_label, tone[x.status]),
        trail: `${link('agreement', a.number, tenants || a.number)} · ${d.units.map((u) => link('unit', u.number, u.unit_no)).join(', ')}`,
        facts: [['Soll', euro(x.target_cents)], ['Ist', euro(x.received_cents)], ['Differenz', euro(x.missing_cents)], ['Bestand', euro(x.balance_cents)],
          ['Konto', linked(accounts || planned) || (x.kind === 'guarantee' ? '' : 'Nicht festgelegt')], ['Aufzufüllen', x.refill_cents ? euro(x.refill_cents) : ''],
          x.kind === 'guarantee' ? ['Zurückzugeben', ended(a) ? (x.to_return ? 'Ja' : 'Nein') : ''] : ['Auszahlbar', ended(a) && !due(x, a) ? euro(x.payable_cents) : '']],
        actions: actions(d, r, rel) };
    },
    details(d, r, rel) {
      const x = d.record; const a = d.agreement;
      // money that has to go back to the tenant stands first
      return `${due(x, a) ? `<p class="pr-todo" data-block="payout">${esc(`Auszahlung offen: ${euro(x.payable_cents)}`)}</p>` : ''}${hints(x.notices)}${x.back_claim_cents ? PropUI.hint(`Die Einbehalte liegen ${euro(x.back_claim_cents)} über dem Bestand: dieser Betrag ist nachzufordern.`) : ''}
        ${movements(d, r, rel)}
        ${r.block({ title: 'Einbehalte', object: 'deposit_claim', rows: d.claims, preset: { deposit: x.number }, empty: 'Keine. „Einbehalt“ hält einen Betrag zurück, z. B. für Nebenkosten.',
    main: (c) => `${c.labels.reason}${c.year ? ` ${c.year}` : ''}`, sub: (c) => [c.labels.status, c.basis, `offen ${euro(c.open_cents)}`].join(' · '), amount: (c) => euro(c.amount_cents) })}
        ${x.kind === 'guarantee' ? '' : settlements(d, r, rel)}
        <section class="pr-box" data-block="about"><h3>Angaben</h3>${facts([['Art', x.labels.kind], ['Fällig am', date(x.due_on)], ['Raten', x.installments], ['Soll-Konto', linked(x.bank_account && link('bank_account', x.bank_account, x.labels.bank_account))],
    ['Bürge', x.guarantor_label || x.guarantor_ref], ['Reserviert für Einbehalte', euro(x.reserved_cents)], ['Dokument (DMS)', x.document_ref], ['Notiz', x.note]])}</section>`;
    },
    related(d, r) {
      return `${r.block({ title: 'Mietverhältnis', rows: [d.agreement], add: false, main: (a) => `${a.number} · ${date(a.start_on)} bis ${a.end_on ? date(a.end_on) : 'unbefristet'}`, sub: (a) => a.status_label, amount: (a) => euro(a.total_rent_cents), href: (a) => href('agreement', a.number) })}
        ${r.block({ title: 'Einheiten', rows: d.units, add: false, main: (u) => `${u.labels.kind} ${u.unit_no}`, sub: (u) => `${u.number} · ${u.labels.building}`, href: (u) => href('unit', u.number) })}
        ${r.block({ title: 'Konten', rows: d.accounts, add: false, empty: 'Noch keines. Unter „Ändern“ das Konto wählen, auf dem die Kaution liegen soll.', main: (a) => a.label, sub: (a) => `${a.holder} · ${a.iban}`, href: (a) => href('bank_account', a.number) })}
        ${r.block({ title: 'Mieter', rows: d.parties, add: false, main: (p) => p.title, sub: (p) => `${p.labels.role} · ${p.contact_ref}` })}`;
    },
  };
})();
