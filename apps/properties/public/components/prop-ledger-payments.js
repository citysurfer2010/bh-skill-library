'use strict';
/** „Zuzuordnen“: every booking with money left over as a card with its proposal and the reason; one click assigns it. */
window.PropLedgerPayments = (() => {
  const { esc, euro, date, badge } = PropUI;
  const UI = PropLedgerUI;
  const ABOUT = 'Von selbst bucht die App nur eindeutige Treffer: eine bestätigte Zahler-IBAN oder den vollen Namen eines Mieters mit passendem Betrag. Alles andere wartet hier.';
  const page = (modal, ref, more) => `/properties/ledger/payments?${new URLSearchParams({ ...more, modal, ref })}`;

  /** „Erledigt“ and „Aussortiert“: where each payment went, why, and the way back. */
  const target = (s) => {
    const tenancy = s.agreement ? `${s.tenants.join(', ')}, ${s.unit} (${s.agreement})` : '';
    if (s.target === 'rent') return `Miete: ${tenancy}`;
    if (s.target === 'deposit') return `Kaution (nur Vermerk): ${tenancy}`;
    if (s.target === 'not_rent') return 'Gehört nicht zur Miete';
    return s.target === 'link' ? `Verknüpft mit ${s.linked}` : `Zurückgegangen (${s.linked})`;
  };
  /** What a link keeps of the list it stands in: the view and how far it was loaded. */
  const kept = (data) => ({ ...(data.view === 'open' ? {} : { view: data.view }), ...(data.items.length > 100 ? { limit: data.items.length } : {}) });
  function doneCard(p, keep) {
    const lines = p.shares.map((s) => `<li class="ld-proposal"><span><span>${esc(target(s))}${p.shares.length > 1 ? ` · ${esc(euro(s.amount_cents))}` : ''}</span><small>${esc([s.reason, /^auto/.test(s.how) ? 'von selbst gebucht' : `von ${s.created_by}`].filter(Boolean).join(' · '))}</small></span></li>`).join('');
    return `<article class="pr-box ld-card" data-card="${esc(p.payment)}"><header class="ld-card-head"><span><strong>${esc(p.counterparty || 'Ohne Namen')}</strong><small>${esc(date(p.booked_on))}${p.amount_cents > 0 ? '' : ` ${badge('Ausgang', 'warn')}`}</small></span>
      <span class="ld-num"><strong>${esc(euro(p.amount_cents))}</strong></span></header><p class="ld-text">${esc(p.text || '')}</p><ul class="ld-proposals">${lines}</ul>
      <div class="ld-card-acts"><a class="ld-act" href="${esc(page('release', p.payment, keep))}">Zuordnung lösen</a></div></article>`;
  }

  function proposal(p, x, i) {
    const tenancy = x.agreement ? `${x.tenants.join(', ')}, ${x.unit} (${x.agreement})` : '';
    const who = x.target === 'link' ? `Gehört zur erfassten Zahlung ${x.payment}` : x.target === 'return' ? `${x.reason}: ${tenancy}` : `${x.target === 'deposit' ? 'Kaution: ' : ''}${tenancy}`;
    const label = x.target === 'link' ? 'Verknüpfen' : x.target === 'return' ? 'Als zurückgegangen buchen' : p.amount_cents < 0 ? 'Als Auszahlung buchen' : 'Zuordnen';
    // without a set up account nothing can be booked there yet
    const button = x.setup === false ? `<a class="bh-btn${i ? '' : ' bh-btn-primary'}" href="${esc(UI.href(x.agreement))}">Konto einrichten</a>`
      : `<button type="button" class="bh-btn${i ? '' : ' bh-btn-primary'}" data-payment="${esc(p.payment)}" data-proposal="${i}">${label}</button>`;
    return `<li class="ld-proposal"><span><span>${esc(who)}${x.amount_cents < p.open_cents ? ` · ${esc(euro(x.amount_cents))}` : ''}</span><small>${esc(x.reasons.join(' · '))}</small>${x.setup === false ? '<small>Das Mieterkonto ist noch nicht eingerichtet. Danach lässt sich die Zahlung zuordnen.</small>' : ''}</span>
      ${button}</li>`;
  }

  const BANK = { missing: 'In BH Finanzen nicht mehr vorhanden', changed: 'In BH Finanzen geändert' };
  const marks = (p) => `${p.bank_state ? badge(BANK[p.bank_state], 'bad') : ''}${p.replaces ? badge(`Vermutlich dieselbe Buchung wie ${p.replaces}`, 'warn') : ''}`;

  function card(p, keep) {
    const incoming = p.amount_cents > 0;
    const rest = p.open_cents < Math.abs(p.amount_cents) ? `<small>Noch offen: ${esc(euro(p.open_cents))}</small>` : '';
    return `<article class="pr-box ld-card" data-card="${esc(p.payment)}"><header class="ld-card-head"><span><strong>${esc(p.counterparty || 'Ohne Namen')}</strong><small>${esc(date(p.booked_on))}${incoming ? '' : ` ${badge('Ausgang', 'warn')}`}</small></span>
      <span class="ld-num"><strong>${esc(euro(p.amount_cents))}</strong>${rest}</span></header>
      ${marks(p) ? `<p>${marks(p)}</p>` : ''}<p class="ld-text">${esc(p.text || '')}${p.iban ? `<small>${esc(p.iban)}</small>` : ''}</p>
      ${p.proposals.length ? `<ul class="ld-proposals">${p.proposals.map((x, i) => proposal(p, x, i)).join('')}</ul>` : '<p class="pr-muted">Kein Vorschlag.</p>'}
      <div class="ld-card-acts"><a class="ld-act" href="${esc(page('assign', p.payment, keep))}">Anderes Mietverhältnis oder aufteilen</a><a class="ld-act" href="${esc(page('skip', p.payment, keep))}">Gehört nicht hierher</a></div>
      ${incoming && p.iban && p.source === 'bank' ? '<p class="pr-muted">Beim Zuordnen merkt sich die App diesen Zahler; seine nächste Zahlung wird von selbst gebucht.</p>' : ''}</article>`;
  }

  const views = (data) => `<nav class="ld-views" aria-label="Ansicht">${[['open', 'Offen', '/properties/ledger/payments', data.waiting_count], ['done', 'Erledigt', '/properties/ledger/payments?view=done'], ['aside', 'Aussortiert', '/properties/ledger/payments?view=aside']]
    .map(([key, label, href, count]) => `<a href="${href}"${data.view === key ? ' aria-current="page"' : ''}>${label}${count === undefined ? '' : ` <span>${count}</span>`}</a>`).join('')}</nav>`;

  const EMPTY = { open: 'Alles zugeordnet. Neue Zahlungen kommen täglich nach dem Bankabruf oder mit „Zahlungen abrufen“.', done: 'Noch nichts zugeordnet.', aside: 'Nichts aussortiert.' };

  function body(data) {
    if (!data.items.length) return `<p class="ld-empty">${EMPTY[data.view]}</p>`;
    const keep = kept(data);
    const lead = data.view !== 'open' ? `${data.shown}, neueste zuerst` : `${data.total} ${data.total === 1 ? 'Zahlung wartet' : 'Zahlungen warten'}`;
    const cards = data.items.map((p) => (data.view === 'open' ? card(p, keep) : doneCard(p, keep))).join('');
    const more = data.total > data.items.length ? '<button type="button" class="bh-btn" data-more>Mehr laden</button>' : '';
    return `<p class="pr-muted">${esc(lead)}</p><div class="ld-cards">${cards}</div>${more}`;
  }

  function draw(host, data, app) {
    host.innerHTML = `<div class="ld-page"><header class="ld-head ld-head-plain"><div class="ld-who ld-title"><h1>Zuzuordnen</h1>${UI.info(ABOUT)}</div>
      <div class="ld-actions"><button type="button" class="bh-btn bh-btn-primary" data-fetch>Zahlungen abrufen</button></div></header>
      <div class="ld-body">${views(data)}${body(data)}</div></div>`;
    host.querySelector('[data-more]')?.addEventListener('click', () => {
      const q = new URLSearchParams(location.search); q.set('limit', data.items.length + 100);
      app.go(`/properties/ledger/payments?${q}`, true);
    });
    const fetch = host.querySelector('[data-fetch]');
    fetch.addEventListener('click', async () => {
      fetch.disabled = true; fetch.textContent = 'Ruft ab …';
      try { await UI.fetchPayments(); await app.reload(); } catch (e) { fetch.disabled = false; fetch.textContent = 'Zahlungen abrufen'; app.fail(e); }
    });
    host.querySelectorAll('[data-proposal]').forEach((b) => b.addEventListener('click', async () => {
      const x = data.items.find((p) => p.payment === b.dataset.payment).proposals[Number(b.dataset.proposal)];
      // a return belongs to the booking that brought the money, a link to the payment by hand: neither names a tenancy
      const part = x.target === 'link' ? { target: 'link', payment: x.payment } : x.target === 'return' ? { target: 'return', payment: x.payment, reason: x.reason } : { target: x.target, agreement: x.agreement };
      b.disabled = true;
      try { await PropLedgerApi.assign(b.dataset.payment, { parts: [{ ...part, amount_cents: x.amount_cents }] }); Toast.show('Zugeordnet', 'success'); await app.reload(); }
      catch (e) { b.disabled = false; app.fail(e); }
    }));
  }

  return { draw };
})();
