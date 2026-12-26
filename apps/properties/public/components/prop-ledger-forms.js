'use strict';
/** The smaller dialogs of the ledger: set up, take back, release, assign and split. open(name, context) picks by ?modal=. */
window.PropLedgerForms = (() => {
  const { esc, euro, date, amount } = PropUI;
  const F = PropLedgerFields; const UI = PropLedgerUI;

  /** Sets the start and books at once, so the account is filled when the page comes back. */
  async function start(account, body) {
    await PropLedgerApi.settings(account.agreement, { version: account.settings.version, ...body });
    Toast.show('Mieterkonto eingerichtet', 'success');
    try {
      const out = await PropLedgerApi.run({ agreement: account.agreement });
      for (const f of out.failed || []) Toast.show(`${f.agreement}: Der Lauf ist gescheitert. ${f.message}`, 'error');
    } catch (e) { Toast.show(`Gebucht wird beim nächsten Lauf: ${e.message}`, 'error'); }
  }

  function setup({ data: a, done, onOpen }) {
    const s = a.settings;
    const values = { side: s.opening_cents < 0 ? 'credit' : 'arrears' };
    return BHModal.open({ title: 'Konto einrichten', submitLabel: 'Speichern',
      body: `<p class="pr-muted">Ab dem Buchungsbeginn entsteht jeden Monat das Soll. Was davor offen oder zu viel gezahlt war, steht im Anfangssaldo; Buchungen davor zeigt das Konto nicht mehr.</p>
        ${F.input('from', 'Buchungsbeginn (Monat)', { value: UI.month(s.ledger_from), hint: 'MM.JJJJ' })}
        ${F.input('opening', 'Anfangssaldo in Euro (leer: keiner)', { value: s.opening_cents ? amount(Math.abs(s.opening_cents)) : '', mode: 'decimal' })}
        ${F.select('side', 'Der Anfangssaldo ist')}
        ${F.input('note', 'Notiz zum Anfangssaldo', { value: s.opening_note || '' })}`,
      onOpen: (dialog) => {
        onOpen(dialog);
        F.selects(dialog, values, { side: { label: 'Der Anfangssaldo ist', options: [{ value: 'arrears', label: 'Rückstand: der Mieter schuldet' }, { value: 'credit', label: 'Guthaben: der Mieter hat zu viel gezahlt' }] } }, () => {});
      },
      onSubmit: async (form) => {
        const from = F.month(form, 'from');
        if (!from) throw Object.assign(new Error('Buchungsbeginn: Monat als MM.JJJJ'), { field: 'from' });
        const cents = Math.abs(F.cents(form, 'opening') ?? 0);
        await start(a, { ledger_from: from, opening_cents: values.side === 'credit' ? -cents : cents, opening_note: F.text(form, 'note') });
        done();
      } });
  }

  /** Unpaid advances inside the opening balance: the app proposes the credit, a person confirms it, at most as proposed. */
  function offset({ data: a, ref, done, onOpen }) {
    const proposal = a.notices.find((n) => n.proposal && String(n.proposal.year) === ref)?.proposal;
    if (!proposal) return null;
    return BHModal.open({ title: 'Gutschrift buchen', submitLabel: 'Gutschrift buchen', onOpen,
      body: `<p>${esc(`Nicht gezahlte Vorauszahlungen aus der Abrechnung ${proposal.year}, die im Anfangssaldo stecken. Vorgeschlagen und höchstens: ${euro(proposal.amount_cents)}.`)}</p>${F.input('amount', 'Betrag in Euro', { value: amount(proposal.amount_cents), mode: 'decimal' })}`,
      onSubmit: async (form) => {
        const cents = F.cents(form, 'amount');
        if (!cents) throw Object.assign(new Error('Betrag: fehlt'), { field: 'amount' });
        await PropLedgerApi.book(a.agreement, { ...proposal, amount_cents: cents });
        done(); Toast.show('Gebucht', 'success');
      } });
  }

  /** A dialog that only asks why: nothing is deleted, the reason stays in the history. */
  const why = (title, lead, submitLabel, send, { done, onOpen }, effect = '') => BHModal.open({ title, submitLabel, onOpen, danger: true,
    body: `<p>${esc(lead)}</p>${F.input('reason', 'Grund')}${effect ? `<p class="ld-effect">${esc(effect)}</p>` : ''}`,
    onSubmit: async (form) => {
      const reason = F.text(form, 'reason');
      if (!reason) throw Object.assign(new Error('Grund: fehlt'), { field: 'reason' });
      await send(reason); done(); Toast.show('Gespeichert', 'success');
    } });

  const saldo = (a, change) => `Saldo: ${UI.balance(a.summary.balance_cents)}, danach ${UI.balance(a.summary.balance_cents + change)}.`;

  /** Says in words what is taken back and what the balance is afterwards. */
  function cancel(context) {
    const a = context.data;
    const booking = a.bookings.find((b) => b.number === context.ref && !b.cancelled_at);
    if (!booking) return null;
    const group = booking.details.group;
    const together = group ? a.bookings.filter((b) => !b.cancelled_at && b.details.group === group) : [booking];
    const lines = a.entries.filter((e) => e.booking && together.some((b) => b.number === e.booking) && !e.reversed && !e.reversal);
    const sum = lines.reduce((s, e) => s + e.debit_cents - e.credit_cents, 0);
    const name = lines.length === 1 ? lines[0].text : booking.label;
    const plan = booking.type === 'installments';
    const what = plan ? `Der Ratenplan${together.length > 1 ? ` über ${together.length} Posten` : ''} vom ${date(booking.booked_on)} wird zurückgenommen.`
      : `${name}${sum ? ` über ${euro(Math.abs(sum))}` : ''} vom ${date(booking.booked_on)} wird mit einer Gegenbuchung zurückgenommen.`;
    return why('Buchung stornieren', what, 'Stornieren', (reason) => PropLedgerApi.cancelBooking(context.ref, reason), context, plan ? `Saldo bleibt ${UI.balance(a.summary.balance_cents)}; alles ist wieder sofort fällig.` : saldo(a, -sum));
  }

  /** A payment taken off this account: the whole booking goes, wherever its parts stand. */
  function undo(name, context) {
    const a = context.data;
    const lines = a.entries.filter((e) => e.type === 'payment' && e.number === context.ref);
    if (!lines.length) return null;
    const [first] = lines;
    const here = lines.reduce((s, e) => s + e.credit_cents - e.debit_cents, 0);
    const what = `${first.label} vom ${date(first.date)} über ${euro(first.total_cents)}`;
    if (name === 'unpay') return why('Zahlung stornieren', `${what}, von Hand erfasst, zählt danach nicht mehr.`, 'Stornieren', (reason) => PropLedgerApi.cancelPayment(context.ref, reason), context, saldo(a, here));
    return why('Zuordnung lösen', `${what} steht danach wieder unter „Zuzuordnen“. Gelöst wird die ganze Zahlung, auch wenn sie auf mehrere Monate oder Konten verteilt ist.`, 'Lösen', (reason) => PropLedgerApi.release(context.ref, { reason }), context, saldo(a, here));
  }

  /** The dialogs on „Zuzuordnen“: assign, sort out, take back. */
  function onPayments(name, context) {
    const payment = context.data.items.find((p) => p.payment === context.ref);
    if (!payment) return null;
    const who = payment.counterparty || 'unbekannt';
    const way = payment.amount_cents > 0 ? 'von' : 'an';
    if (context.data.view !== 'open') {
      return name === 'release' && why('Zuordnung lösen', `Die Zahlung vom ${date(payment.booked_on)} über ${euro(Math.abs(payment.amount_cents))} ${way} ${who} steht danach wieder unter „Offen“ und zählt bis dahin in keinem Konto.`, 'Lösen', (reason) => PropLedgerApi.release(context.ref, { reason }), context);
    }
    if (name === 'assign') return PropLedgerAssign.open({ ...context, payment });
    return name === 'skip' && why('Gehört nicht hierher', `${euro(payment.open_cents)} ${way} ${who} zählen dann in keinem Mieterkonto. Unter „Aussortiert“ lässt sich das wieder lösen.`, 'Aussortieren', (reason) => PropLedgerApi.assign(context.ref, { parts: [{ target: 'not_rent', reason }] }), context);
  }

  function open(name, context) {
    const { data, at } = context;
    if (at.view === 'assign') return onPayments(name, context) || null;
    if (name === 'setup' || (name === 'booking' && !data.setup)) return setup(context);
    if (name === 'booking') return PropLedgerBooking.open(context);
    if (name === 'offset') return offset(context);
    if (name === 'cancel') return cancel(context);
    return name === 'release' || name === 'unpay' ? undo(name, context) : null;
  }

  return { open, start };
})();
