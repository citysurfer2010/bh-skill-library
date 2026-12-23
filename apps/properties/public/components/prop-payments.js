'use strict';
/**
 * „Laufende Zahlungen“: what has to be done at the bank, from which account and to which. The app changes nothing there: a
 * person confirms what was changed, or enters the order that was set up.
 */
window.PropLists = window.PropLists || {};
(() => {
  const { esc, euro, date, hint, iban, today, parseDate, amount, parseAmount } = PropUI;
  const INTERVAL = { monthly: 'monatlich', quarterly: 'vierteljährlich', half_year: 'halbjährlich', yearly: 'jährlich' };
  const METHOD = { direct_debit: 'Lastschrift', transfer: 'Überweisung', standing_order: 'Dauerauftrag' };
  /** What a retroactive resolution leaves open: one amount to transfer, or what was paid too much. */
  function arrears({ retroactive: x, due_now: due }) {
    if (!x) return '';
    const missed = due?.missing_cents ? ` + ${euro(due.missing_cents)} ausgebliebene Zahlung zum ${due.missing_on.map(date).join(' und ')}` : '';
    const parts = due ? `${euro(due.increase_cents)} Erhöhung (${x.span})${missed}` : x.span;
    return `<p class="pr-todo">${esc(nbsp(due ? `Jetzt zu überweisen: ${euro(due.total_cents)}` : `Rückwirkend überzahlt: ${euro(Math.abs(x.amount_cents))}`))}</p>
      <p class="pr-muted">${esc(nbsp(`${parts}. ${x.note ? `${x.note} ` : ''}Nach dem Ausgleich „Erledigt am“ eintragen.`))}</p>`;
  }
  const fail = (e) => Toast.show(e.message, 'error');
  const nbsp = (text) => String(text).replace(/ €/g, '\u00a0€');

  /** One side of a payment: which account, readable; the receiving one can be copied. */
  function side(data, title, number, copy) {
    const a = data.accounts[number];
    if (!a) return `<div class="pr-side"><span class="pr-side-title">${title}</span><span class="pr-muted">Nicht festgelegt</span></div>`;
    return `<div class="pr-side"><span class="pr-side-title">${title}</span><a class="pr-link" href="${esc(PropUI.href('bank_account', number))}">${esc(a.label)}</a>
      <span class="pr-iban">${esc(a.iban)}</span>${copy ? `<button type="button" class="bh-btn" data-copy="${esc(a.iban.replace(/ /g, ''))}">IBAN kopieren</button>` : ''}</div>`;
  }

  function row(data, r, i) {
    const todo = r.notices.filter((n) => n.todo);
    const units = [...new Set(r.obligations.map((o) => o.unit_no).filter(Boolean))].join(', ');
    const orders = r.orders.map((o) => `${o.number}: ${euro(o.amount_cents)} ${INTERVAL[o.interval]}`).join(' · ');
    return `<section class="pr-box pr-payment" data-payment="${i}"><header class="pr-box-head"><h3>${esc([r.label, units].filter(Boolean).join(' · '))}</h3>
      <strong class="pr-num">${esc(euro(r.month_cents))} je Monat</strong></header>
      ${todo.map((n) => `<p class="pr-todo">${esc(nbsp(n.text))}</p>`).join('')}
      ${arrears(r)}
      ${r.notices.filter((n) => !n.todo && n.code !== 'retroactive' && !(r.due_now && n.code === 'booking_missing')).map((n) => hint(n.text, n.severity)).join('')}
      <div class="pr-sides">${side(data, 'Von Konto', r.pay_account, false)}${side(data, 'An', r.payee_account, true)}</div>
      <p class="pr-muted">${esc([METHOD[r.payment_method], orders || 'Kein Auftrag', `${euro(r.year_cents)} je Jahr`].filter(Boolean).join(' · '))}</p>
      <div class="pr-actions">${r.notices.some((n) => n.confirmable) ? `<button type="button" class="bh-btn bh-btn-primary" data-confirm="${i}">In der Bank geändert</button>` : ''}
      ${r.notices.some((n) => n.code === 'payee_split') ? `<button type="button" class="bh-btn" data-edit-order="${i}">Auftrag bearbeiten</button>` : ''}
      ${r.retroactive ? `<button type="button" class="bh-btn" data-settled="${i}">Erledigt am eintragen</button>` : ''}
      ${r.no_order ? `<button type="button" class="bh-btn bh-btn-primary" data-order="${i}">Dauerauftrag anlegen</button>` : ''}</div></section>`;
  }

  const proposal = (data, p, i) => `<section class="pr-box" data-proposal="${i}"><header class="pr-box-head"><h3>${esc(p.counterparty || 'Unbekannter Empfänger')}</h3>
    <strong class="pr-num">${esc(euro(p.amount_cents))} ${INTERVAL[p.interval]}</strong></header>
    <div class="pr-sides">${side(data, 'Von Konto', p.pay_account, false)}<div class="pr-side"><span class="pr-side-title">An</span><span class="pr-iban">${esc(iban(p.iban))}</span></div></div>
    <p class="pr-muted">${esc(`${p.count} Abbuchungen, zuletzt am ${date(p.last_on)}, aber kein Dauerauftrag erfasst.`)}</p>
    <div class="pr-actions"><button type="button" class="bh-btn" data-take="${i}">Übernehmen</button></div></section>`;

  /** Asks what was changed at the bank; a waiting new version only needs the day. */
  async function confirm(data, r, reload) {
    const waiting = r.orders.find((o) => o.pending);
    const todo = r.notices.filter((n) => n.todo);
    // the hints name the order, the new amount, the day and the receiving account
    const named = todo.find((n) => r.orders.some((o) => o.number === n.order))?.order;
    const ref = waiting ? waiting.pending : named || r.orders[0].number;
    const note = (code) => todo.find((n) => n.code === code && (!n.order || n.order === ref));
    const change_ = note('adjust_amount'); const receiver = note('adjust_payee'); const payee = receiver?.account;
    const order = await PropApi.get('standing_order', ref);
    const text = todo.map((n) => n.text).join(' ');
    const sum = change_?.target_cents; const from = date((change_ || receiver)?.from || today());
    const field = (name, label, value, kind, required = true) => `<label class="bh-field" data-field="${name}"><span class="bh-label${required ? ' bh-label-required' : ''}">${label}</span><input class="bh-input" name="${name}" data-kind="${kind}" value="${esc(value)}" ${required ? 'required' : ''} autocomplete="off"></label>`;
    const ending = !waiting && !!note('pay_account_ends');
    const own = Object.entries(data.accounts).filter(([n, a]) => n !== r.pay_account && a.kind !== 'weg' && a.state !== 'ended').map(([value, a]) => ({ value, label: `${a.label}, ${a.iban}` }));
    let account = '';
    const change = waiting ? '' : `${ending ? '<div class="bh-field" data-field="pay_account"><span class="bh-label bh-label-required">Neues Auftragskonto</span><div data-account></div></div>' : ''}${field('amount_cents', `Neuer Betrag (${INTERVAL[order.interval]})`, amount(sum ?? order.amount_cents), 'euro')}${field('valid_from', 'Gültig ab', from, 'date')}
      ${payee ? `<label class="pr-check"><input type="checkbox" name="payee" checked> Neues Empfängerkonto ${esc(payee)} eingetragen</label>` : ''}`;
    BHModal.open({ title: 'In der Bank geändert', submitLabel: 'Bestätigen',
      body: `<p>${esc(nbsp(text))}</p>${change}${field('changed_on', 'In der Bank geändert am', date(today()), 'date')}<p class="pr-muted">Die App ändert nichts bei der Bank.</p>`,
      onOpen: (dialog) => {
        if (!ending) return;
        const select = BHSelectCore.create(dialog.querySelector('[data-account]'), { value: '', label: 'Neues Auftragskonto', options: own, onChange: (v) => { account = v; select.update({ value: v }); } });
      },
      onSubmit: async (form) => {
        const read = (name, parse, what) => { const v = parse(form.elements[name].value); if (v === null || v === '') throw Object.assign(new Error(what), { field: name }); return v; };
        const body = { version: order.version, changed_on: read('changed_on', parseDate, 'Datum: bitte als TT.MM.JJJJ') };
        if (!waiting) {
          const cents = read('amount_cents', parseAmount, 'Betrag: bitte als Betrag, z. B. 1.234,50');
          if (cents !== order.amount_cents) body.amount_cents = cents;
          body.valid_from = read('valid_from', parseDate, 'Gültig ab: bitte als TT.MM.JJJJ');
          if (form.elements.payee?.checked) body.payee_account = payee;
          if (ending) {
            if (!account) throw Object.assign(new Error('Neues Auftragskonto wählen'), { field: 'pay_account' });
            body.pay_account = account;
          }
        }
        await PropApi.confirmOrder(ref, body);
        Toast.show('Bestätigt', 'success');
        await reload();
      } });
  }

  /** Editing the entry itself: the one who has to split or close an order, or to enter the day a difference was settled. */
  const edit = async (object, ref, reload, first) => PropForm.open({ object, record: await PropApi.get(object, ref), first, onDone: reload });

  function createOrder(r, reload) {
    const [first, ...more] = r.obligations;
    PropForm.open({ object: 'standing_order', title: 'Dauerauftrag anlegen', preset: { [first.object]: first.number }, hide: ['replaces', 'confirmed_on', 'tax_notice', 'contract'],
      initial: { method: 'standing_order', pay_account: r.pay_account || '', payee_account: r.payee_account || '', amount_cents: r.month_cents, interval: 'monthly', valid_from: today() },
      extra: { html: '<p class="pr-muted">Hier wird festgehalten, was bei der Bank eingerichtet ist. Die App ändert dort nichts.</p>', mount: () => {},
        read: () => (more.length ? { children: { standing_order_item: more.map((o) => ({ [o.object]: o.number })) } } : {}) },
      onDone: reload }).catch(fail);
  }

  /** A receiver the app does not know yet is entered as an account together with the order. */
  function takeOver(data, p, reload) {
    const known = Object.keys(data.accounts).find((n) => data.accounts[n].iban.replace(/ /g, '') === p.iban);
    let created = known || '';
    PropForm.open({ object: 'standing_order', title: 'Vorschlag übernehmen', hide: ['replaces', 'confirmed_on', ...(known ? [] : ['payee_account'])],
      initial: { method: 'standing_order', pay_account: p.pay_account, payee_account: created, amount_cents: p.amount_cents, interval: p.interval, execution_day: p.execution_day, valid_from: today() },
      extra: { html: known ? '' : `<p class="pr-muted">${esc(`Das Empfängerkonto ${iban(p.iban)} (${p.counterparty || 'ohne Namen'}) wird mit angelegt.`)}</p>`, mount: () => {}, read: () => ({}),
        before: async (body) => {
          if (!created) {
            const name = p.counterparty || 'Unbekannter Empfänger';
            created = (await PropApi.create('bank_account', { holder: name, label: name, iban: p.iban, valid_from: p.last_on, valid_from_estimated: true })).number;
          }
          body.payee_account = created;
        } },
      onDone: reload }).catch(fail);
  }

  PropLists.payments = {
    one: 'Zahlung', many: 'Zahlungen', search: 'Verpflichtung, Einheit, Nummer …',
    async prepare(data) {
      const { items } = await PropApi.lists('accounts');
      data.accounts = Object.fromEntries(items.map((a) => [a.number, a]));
    },
    render(host, data, reload) {
      const proposals = data.view === 'all' ? data.suggestions : [];
      host.innerHTML = `<div class="pr-grid pr-stack">${data.bookings_message ? hint(data.bookings_message) : ''}
        ${data.items.length ? `<p class="pr-sumline"><strong>Summe</strong><span class="pr-num">${esc(euro(data.summary.month_cents))} je Monat · ${esc(euro(data.summary.year_cents))} je Jahr</span></p>` : ''}
        ${data.items.map((r, i) => row(data, r, i)).join('') || '<p class="pr-muted">In dieser Ansicht steht nichts. Zahlungen erscheinen, sobald Hausgeld, Grundsteuer oder Verträge mit Beträgen erfasst sind.</p>'}
        ${proposals.length ? `<h2 class="pr-heading">Vorschläge aus den Buchungen</h2>${proposals.map((p, i) => proposal(data, p, i)).join('')}` : ''}</div>`;
      host.firstElementChild.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.copy) PropUI.copy(b.dataset.copy, 'IBAN kopiert');
        else if (b.dataset.confirm) confirm(data, data.items[b.dataset.confirm], reload).catch(fail);
        else if (b.dataset.editOrder) edit('standing_order', data.items[b.dataset.editOrder].orders[0].number, reload).catch(fail);
        else if (b.dataset.settled) edit('charge', data.items[b.dataset.settled].retroactive.charges.at(-1), reload, ['retro_settled_on']).catch(fail);
        else if (b.dataset.order) createOrder(data.items[b.dataset.order], reload);
        else if (b.dataset.take) takeOver(data, proposals[b.dataset.take], reload);
      });
    },
  };
})();
