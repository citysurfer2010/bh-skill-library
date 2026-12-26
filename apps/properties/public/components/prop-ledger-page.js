'use strict';
/**
 * One account: the head stays on top (tenant, unit, balance, state, the one main action), below it the month view. Looking
 * only; changes go through the pencil and the dialogs, each with its own address.
 */
window.PropLedgerPage = (() => {
  const { esc, euro, date, hint, facts, href: record } = PropUI;
  const UI = PropLedgerUI;
  const PENCIL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>';
  const ABOUT = 'Soll ist, was der Monat kostet, samt Minderungen und anderen Buchungen. Ist ist das Geld, das auf diesen Monat verrechnet wurde. Zuerst wird die älteste offene Forderung bezahlt, außer der Zahler nennt Monat oder Zweck.';

  function head(a) {
    const s = a.summary;
    // the amount says itself what it is; a word beside it only where there is no amount
    const word = s.balance_cents > 0 ? 'offen' : s.balance_cents < 0 ? 'Guthaben' : 'ausgeglichen';
    const amount = !a.setup ? UI.state(a.state_label) : `${a.state_label === 'Ratenplan' ? UI.state(a.state_label) : ''}<span class="ld-amount${s.overdue_cents > 0 ? ' is-bad' : ''}">${esc(euro(Math.abs(s.balance_cents)))}</span><span class="ld-caption">${word}</span>`;
    return `<header class="ld-head"><div class="ld-who"><h1>${esc(a.tenants.join(', ') || a.agreement)}</h1><p>${esc(`${a.unit} · ${a.address}`)} · <a class="pr-link" href="${esc(record('agreement', a.agreement))}">${esc(a.agreement)}</a></p></div>
      <div class="ld-sum">${amount}</div>
      <div class="ld-actions"><a class="ld-pencil" href="${esc(UI.href(a.agreement, { modal: 'setup' }))}" aria-label="Buchungsbeginn und Anfangssaldo bearbeiten" title="Buchungsbeginn und Anfangssaldo bearbeiten">${PENCIL}</a>
      ${a.setup ? `<a class="bh-btn bh-btn-primary" href="${esc(UI.href(a.agreement, { modal: 'booking' }))}">Buchung erfassen</a>` : ''}</div></header>`;
  }

  function wire(host, a, app) {
    host.querySelectorAll('[data-confirm]').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { await PropLedgerApi.confirmNotice(a.agreement, a.notices[Number(b.dataset.confirm)].confirm); Toast.show('Gespeichert', 'success'); await app.reload(); } catch (e) { b.disabled = false; app.fail(e); }
    }));
  }

  function summary(a) {
    const s = a.summary; const start = a.settings;
    return `<div class="ld-facts">${facts([['Davon fällig', euro(s.due_cents)], ['Ältester offener Monat', UI.month(s.oldest_open_month) || 'Keiner'], ['Tage überfällig', String(s.days_overdue)],
      ['Letzte Zahlung', s.last_payment ? `${date(s.last_payment.date)} · ${euro(s.last_payment.amount_cents)}` : 'Keine'], ['Miete im Monat', euro(a.rent_cents)],
      ['Buchungsbeginn', `${UI.month(start.ledger_from)}${start.opening_cents ? ` · Anfangssaldo ${UI.balance(start.opening_cents)}` : ''}`]])}</div>`;
  }

  const reversed = (a) => {
    const line = (text, reason, value) => `<li class="ld-void"><span>${esc(text)}${reason ? `<small>${esc(reason)}</small>` : ''}</span><span class="ld-num">${esc(value)}</span></li>`;
    const rows = a.entries.filter((e) => e.reversed || e.reversal).map((e) => line(`${date(e.date)} · ${e.text}`, e.reason, euro(e.debit_cents - e.credit_cents)));
    // an instalment plan has no line of its own in the account, so its cancellation is named here, once per plan
    const plans = new Map(a.bookings.filter((b) => b.cancelled_at && b.type === 'installments').map((b) => [b.details.group || b.number, b]));
    rows.push(...[...plans.values()].map((b) => line(`${date(b.booked_on)} · Ratenplan, storniert am ${date(b.cancelled_at.slice(0, 10))}`, b.cancel_reason, '')));
    return `<ul class="ld-lines">${rows.join('') || '<li class="pr-muted">Keine stornierten Buchungen.</li>'}</ul>`;
  };

  /** The first time: what the app proposes, taken over with one button. */
  async function propose(box, a, app) {
    try {
      const out = await PropLedgerApi.run({ dry_run: true, agreement: a.agreement });
      const row = out.rows.find((r) => r.agreement === a.agreement);
      if (!box.isConnected) return;
      if (!row) { box.innerHTML = `<p>Das Mietverhältnis hat noch nicht begonnen. Das Konto lässt sich später einrichten.</p>`; return; }
      // months between the contract start and the proposal would silently drop out: say which, and offer to keep them
      const starts = a.start_on.slice(0, 7);
      const before = `${row.ledger_from.slice(0, 4)}-${row.ledger_from.slice(5, 7)}`;
      const last = new Date(Date.UTC(Number(before.slice(0, 4)), Number(before.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
      const left = before > starts ? hint(`Vertragsbeginn ${UI.month(starts)}. Für ${UI.month(starts)}${last > starts ? ` bis ${UI.month(last)}` : ''} wurden keine Zahlungen gefunden, diese Monate zählen nicht mit.`) : '';
      box.innerHTML = `${UI.failed(out.fetch_failed)}${UI.failedRuns(out.failed)}<p><strong>Vorschlag: Buchungsbeginn ${UI.month(row.ledger_from)}</strong></p>
        <p>${row.payments_found ? 'Der erste Monat, für den Zahlungen vorliegen.' : 'Es wurden keine Zahlungen gefunden, deshalb der laufende Monat.'} Damit stehen ${esc(euro(row.due_total_cents))} Soll gegen ${esc(euro(row.paid_cents))} Ist: ${esc(UI.balance(row.open_cents))}.${row.payments_found && !row.paid_cents ? ' Die Zahlungen warten danach unter Zuzuordnen.' : ''}</p>${left}
        <div class="pr-actions"><button type="button" class="bh-btn bh-btn-primary" data-take>So übernehmen</button>${left ? '<button type="button" class="bh-btn" data-from-start>Ab Vertragsbeginn</button>' : ''}<a class="bh-btn" href="${esc(UI.href(a.agreement, { modal: 'setup' }))}">Anders festlegen</a></div>`;
      for (const [selector, ledger_from] of [['[data-take]', row.ledger_from], ['[data-from-start]', starts]]) {
        const button = box.querySelector(selector);
        button?.addEventListener('click', async () => {
          const label = button.textContent;
          button.disabled = true; button.textContent = 'Übernimmt …';
          try { await PropLedgerForms.start(a, { ledger_from }); await app.reload(); } catch (e) { button.disabled = false; button.textContent = label; app.fail(e); }
        });
      }
    } catch (e) { if (box.isConnected) box.innerHTML = `${hint(e.message, 'blocking')}<a class="bh-btn" href="${esc(UI.href(a.agreement, { modal: 'setup' }))}">Von Hand festlegen</a>`; }
  }

  function draw(host, a, app, { withReversed, open }) {
    const body = !a.setup ? `<section class="pr-box"><h3>Noch nicht eingerichtet</h3><p>Ohne Buchungsbeginn wird nichts gebucht und keine Zahlung zugeordnet.</p><div data-proposal><p class="pr-muted">Vorschlag wird berechnet …</p></div></section>`
      : `${PropLedgerBlocks.notices(a)}${summary(a)}${PropLedgerBlocks.agreed(a)}<section class="ld-account"><header class="ld-title"><h2>Konto</h2>${UI.info(ABOUT)}</header>${PropLedgerBlocks.unplaced(a)}${PropLedgerMonths.html(a, open)}</section>
        <a class="ld-act" href="${esc(UI.href(a.agreement, withReversed ? null : { reversed: 1 }))}">${withReversed ? 'Stornos ausblenden' : 'Stornos anzeigen'}</a>${withReversed ? reversed(a) : ''}`;
    host.innerHTML = `<div class="ld-page">${head(a)}<div class="ld-body">${body}</div></div>`;
    wire(host, a, app);
    if (!a.setup) propose(host.querySelector('[data-proposal]'), a, app);
  }

  return { draw };
})();
