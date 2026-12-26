'use strict';
/**
 * The blocks of an account above its months: what to know and do (arrears in one box), what has been agreed (instalments,
 * reductions) and money that stands in no month.
 */
window.PropLedgerBlocks = (() => {
  const { esc, euro, date, hint, today } = PropUI;
  const UI = PropLedgerUI;
  const METHOD = { bank: 'Bank', platform: 'Plattform', cash: 'Bar', transfer: 'Überweisung' };
  const ARREARS = ['arrears', 'termination_level', 'nothing_by_tenth'];

  /** One box instead of three: how much, since when, what to do next, and whether it is serious. */
  function arrears(a) {
    const codes = a.notices.map((n) => n.code);
    if (!codes.includes('arrears') && !codes.includes('termination_level')) return '';
    const late = a.open.filter((c) => c.overdue);
    const months = [...new Set(late.map((c) => c.month))].sort();
    const since = months.length > 1 ? `${months.length} Monate mit Rückstand, seit ${UI.month(months[0])}` : `Rückstand aus ${UI.month(months[0])}`;
    const waiting = codes.includes('waiting_payments') ? 'zuerst die wartenden Zahlungen zuordnen, dann ' : '';
    const serious = codes.includes('termination_level') ? '<span>Der Rückstand ist so hoch, dass eine fristlose Kündigung in Betracht kommen kann (§ 543 BGB). Vorher rechtlich prüfen lassen.</span>' : '';
    return `<div class="pr-hint is-warning ld-arrears"><strong>${esc(`${since}: ${euro(a.summary.overdue_cents)} fällig.`)}</strong><span>Nächster Schritt: ${waiting}den Mieter anschreiben oder Raten vereinbaren.</span>${serious}</div>`;
  }

  const action = (a, n, i) => (n.code === 'waiting_payments' ? '<a class="bh-btn" href="/properties/ledger/payments">Zuordnen</a>'
    : n.proposal ? `<a class="bh-btn" href="${esc(UI.href(a.agreement, { modal: 'offset', ref: n.proposal.year }))}">Gutschrift buchen (${esc(euro(n.proposal.amount_cents))})</a>`
      : n.confirm ? `<button type="button" class="bh-btn" data-confirm="${i}">Geprüft, ist enthalten</button>` : '');

  /** Money waiting first, then the arrears, then the rest; what a person can do stands right below its hint. */
  function notices(a) {
    const box = arrears(a);
    const one = (n, i) => { const act = action(a, n, i); return `${hint(n.text, n.severity)}${act ? `<div class="pr-actions">${act}</div>` : ''}`; };
    const rows = a.notices.map((n, i) => ({ n, html: box && ARREARS.includes(n.code) ? '' : one(n, i) }));
    const first = rows.filter((r) => r.n.code === 'waiting_payments').map((r) => r.html).join('');
    return `${first}${box}${rows.filter((r) => r.n.code !== 'waiting_payments').map((r) => r.html).join('')}`;
  }

  /** "9 Raten: 8 × 100,00 €, letzte 20,00 € am 09.09.2027." */
  function planText(parts) {
    const last = parts[parts.length - 1];
    if (parts.length === 1) return `1 Rate: ${euro(last.amount_cents)} am ${date(last.due_on)}.`;
    if (parts.every((p) => p.amount_cents === last.amount_cents)) return `${parts.length} Raten zu je ${euro(last.amount_cents)}, letzte am ${date(last.due_on)}.`;
    const same = parts.slice(0, -1).every((p) => p.amount_cents === parts[0].amount_cents);
    return `${parts.length} Raten: ${same ? `${parts.length - 1} × ${euro(parts[0].amount_cents)}, ` : ''}letzte ${euro(last.amount_cents)} am ${date(last.due_on)}.`;
  }

  const row = (a, title, detail, booking) => `<li class="ld-agreed"><span><strong>${esc(title)}</strong><small>${esc(detail)}</small></span>
    <a class="ld-act" href="${esc(UI.href(a.agreement, { modal: 'cancel', ref: booking }))}">Stornieren</a></li>`;

  /** Instalment plans still running and reductions not over yet, each with its way back. */
  function agreed(a) {
    const live = a.bookings.filter((b) => !b.cancelled_at);
    const groups = new Map();
    for (const b of live.filter((x) => x.type === 'installments')) groups.set(b.details.group || b.number, [...(groups.get(b.details.group || b.number) || []), b]);
    const plans = [...groups].filter(([, list]) => list.some((b) => a.open.some((c) => c.item === b.details.item))).map(([, list]) => {
      const days = new Map();
      for (const p of list.flatMap((b) => b.details.parts)) days.set(p.due_on, (days.get(p.due_on) || 0) + p.amount_cents);
      const parts = [...days].sort(([x], [y]) => x.localeCompare(y)).map(([due_on, amount_cents]) => ({ due_on, amount_cents }));
      const next = parts.find((p) => p.due_on >= today());
      const items = new Set(list.map((b) => b.details.item));
      const missed = a.open.filter((c) => items.has(c.item) && c.instalment && c.overdue);
      const late = missed.length ? ` Verpasst: ${euro(missed.reduce((s, c) => s + c.open_cents, 0))}, fällig seit ${date(missed.map((c) => c.due_on).sort()[0])}.` : '';
      return row(a, list.length > 1 ? `Ratenplan über ${list.length} Posten` : 'Ratenplan', `${planText(parts)}${next ? ` Nächste: ${euro(next.amount_cents)} am ${date(next.due_on)}.` : ''}${late}`, list[0].number);
    });
    const reductions = live.filter((b) => b.type === 'reduction' && (!b.details.to || b.details.to >= today())).map((b) => {
      const d = b.details;
      const size = d.percent ? `${PropUI.number(d.percent)} %` : `${euro(d.monthly_cents)} je Monat`;
      return row(a, `Mietminderung ${size}`, `ab ${date(d.from)}${d.to ? ` bis ${date(d.to)}` : ', bis auf Weiteres'}${b.reason ? ` · ${b.reason}` : ''}`, b.number);
    });
    const rows = [...plans, ...reductions];
    return rows.length ? `<section class="ld-agreements"><h2>Vereinbarungen</h2><ul class="ld-lines">${rows.join('')}</ul></section>` : '';
  }

  /** Credit not used yet and payments back to the tenant: they stand in no month, so they stand here. */
  function unplaced(a) {
    const rows = (a.unplaced || []).map((u) => {
      const credit = u.type === 'credit';
      const bank = u.method === 'bank';
      const origin = `${credit ? 'aus der Zahlung' : 'Auszahlung'} vom ${date(u.date)} · ${METHOD[u.method]}${credit && u.total_cents !== u.cents ? ` · ${euro(u.cents)} von ${euro(u.total_cents)}` : ''}`;
      return `<li class="ld-agreed"><span><strong>${esc(credit ? `Guthaben, noch nicht verrechnet: ${euro(u.cents)}` : `An den Mieter ausgezahlt: ${euro(u.cents)}`)}</strong><small>${esc(origin)}</small></span>
        <a class="ld-act" href="${esc(UI.href(a.agreement, { modal: bank ? 'release' : 'unpay', ref: u.payment }))}">${bank ? 'Zuordnung lösen' : 'Zahlung stornieren'}</a></li>`;
    });
    return rows.length ? `<ul class="ld-lines ld-unplaced">${rows.join('')}</ul>` : '';
  }

  return { notices, agreed, unplaced, planText };
})();
