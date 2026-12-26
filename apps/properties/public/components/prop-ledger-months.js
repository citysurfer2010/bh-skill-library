'use strict';
/**
 * The account month by month, newest first: Soll, Ist, Offen in three columns with one right edge. A month folds open to its
 * rent positions and payments; everything else (reduction, statement, repair, fees …) stands as its own line in plain words.
 */
window.PropLedgerMonths = (() => {
  const { esc, euro, date, badge } = PropUI;
  const { month, href } = PropLedgerUI;
  const TONE = { paid: 'ok', partial: 'warn', open: '', overdue: 'bad', overpaid: 'ok' };
  // money left over stands above the months, not on one of them
  const statusOf = (m) => (m.status === 'overpaid' ? 'Bezahlt' : m.status_label);
  const METHOD = { bank: 'Bank', platform: 'Plattform', cash: 'Bar', transfer: 'Überweisung' };
  const cells = (name, soll, ist, offen) => `<span class="ld-name">${name}</span><span class="ld-num">${soll}</span><span class="ld-num">${ist}</span><span class="ld-num">${offen}</span>`;
  const money = (cents) => (cents ? esc(euro(cents)) : '');
  const signed = (e) => e.debit_cents - e.credit_cents;
  const regular = (e) => e.source === 'monthly' && e.kind !== 'reduction';

  function detail(ref, m, lines) {
    const positions = lines.filter(regular).map((e) => `<li class="ld-row">${cells(esc(e.label), money(signed(e)), '', money(e.open_cents))}</li>`);
    const payments = m.payments.map((p) => {
      const bank = p.method === 'bank';
      return `<li class="ld-row">${cells(`Zahlung ${esc(date(p.date))} <small>${esc(METHOD[p.method])}${p.total_cents > p.cents ? ` · ${esc(euro(p.cents))} von ${esc(euro(p.total_cents))}` : ''}</small>`, '', money(p.cents), '')}
        <a class="ld-act" href="${esc(href(ref, { modal: bank ? 'release' : 'unpay', ref: p.payment }))}">${bank ? 'Zuordnung lösen' : 'Zahlung stornieren'}</a></li>`;
    });
    return `<ul class="ld-lines">${positions.join('')}${payments.join('') || '<li class="ld-row"><span class="ld-name pr-muted">Keine Zahlung</span></li>'}</ul>`;
  }

  /** A reduction, statement, opening balance or booking by hand: its own line, the amount in the column Soll. */
  function extra(account, e) {
    const booking = e.booking ? account.bookings.find((b) => b.number === e.booking) : null;
    const due = e.due_on && signed(e) > 0 ? `fällig ${date(e.due_on)}` : '';
    const note = [e.text === e.label ? '' : e.text, due, booking?.document_ref && `Beleg ${booking.document_ref}`, booking?.case_ref && `Vorgang ${booking.case_ref}`].filter(Boolean).join(' · ');
    return `<li class="ld-row">${cells(esc(e.label), `${signed(e) > 0 ? '+' : ''}${esc(euro(signed(e)))}`, '', money(e.open_cents))}
      ${note ? `<span class="ld-note">${esc(note)}</span>` : ''}
      ${e.booking ? `<a class="ld-act" href="${esc(href(account.agreement, { modal: 'cancel', ref: e.booking }))}">Stornieren</a>` : ''}</li>`;
  }

  function block(account, m, open) {
    const lines = account.entries.filter((e) => e.type !== 'payment' && e.month === m.month && !e.reversed && !e.reversal);
    const others = lines.filter((e) => !regular(e));
    return `<section class="ld-month" data-month="${m.month}"><details${open ? ' open' : ''}><summary class="ld-row">${cells(`<strong>${month(m.month)}</strong> ${badge(statusOf(m), TONE[m.status])}`,
      esc(euro(m.total_cents)), esc(euro(m.paid_cents)), esc(euro(m.open_cents)))}</summary>${detail(account.agreement, m, lines)}</details>
      ${others.length ? `<ul class="ld-lines ld-extra">${others.map((e) => extra(account, e)).join('')}</ul>` : ''}</section>`;
  }

  /** open: months already folded open keep that after a change. */
  function html(account, open = new Set()) {
    if (!account.months.length) return '<p class="pr-muted">Noch nichts gebucht. Die Sollstellung entsteht mit dem nächsten Lauf.</p>';
    const years = new Map();
    for (const m of [...account.months].reverse()) years.set(m.month.slice(0, 4), [...(years.get(m.month.slice(0, 4)) || []), m]);
    const sum = (list, key) => euro(list.reduce((s, m) => s + m[key], 0));
    return `<div class="ld-row ld-columns">${cells('Monat', 'Soll', 'Ist', 'Offen')}</div>${[...years].map(([year, list]) =>
      `<h3 class="ld-row ld-year">${cells(year, esc(sum(list, 'total_cents')), esc(sum(list, 'paid_cents')), esc(sum(list, 'open_cents')))}</h3>${list.map((m) => block(account, m, open.has(m.month))).join('')}`).join('')}`;
  }

  return { html };
})();
