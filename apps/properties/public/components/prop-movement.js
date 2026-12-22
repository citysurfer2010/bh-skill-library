'use strict';
/** Booking on a deposit: per kind only the fields it needs, accounts and amount prefilled; a storno asks first. */
window.PropMovement = (() => {
  const { esc, euro, today } = PropUI;
  const TITLES = { payment: 'Einzahlung Mieter', transfer: 'Umbuchung', refund: 'Rückzahlung', interest: 'Zinsen', offset: 'Verrechnung', guarantee_in: 'Bürgschaft erhalten', guarantee_out: 'Bürgschaft zurückgegeben', guarantee_call: 'Bürgschaft in Anspruch genommen' };
  const FIELDS = { payment: ['amount_cents', 'booked_on', 'to_account', 'payment_ref', 'note'], transfer: ['amount_cents', 'booked_on', 'from_account', 'to_account', 'note'],
    refund: ['amount_cents', 'booked_on', 'from_account', 'payment_ref', 'note'], interest: ['amount_cents', 'booked_on', 'to_account', 'note'],
    offset: ['claim', 'amount_cents', 'booked_on', 'from_account', 'note'], guarantee_in: ['amount_cents', 'booked_on', 'note'], guarantee_out: ['amount_cents', 'booked_on', 'note'],
    guarantee_call: ['claim', 'amount_cents', 'booked_on', 'note'] };
  const fail = (e) => Toast.show(e.message, 'error');

  /** d: the dossier of the deposit */
  async function open(kind, d, reload) {
    const x = d.record;
    const [schema, accounts] = await Promise.all([PropForm.load(), PropApi.lists('accounts')]);
    const lies = [...x.balances].sort((a, b) => b.balance_cents - a.balance_cents)[0];
    const claims = d.claims.filter((c) => c.status === 'determined' && c.open_cents > 0);
    const onClaim = FIELDS[kind].includes('claim');
    if (onClaim && !claims.length) { Toast.show('Das geht nur auf einen festgestellten Einbehalt: erst den Einbehalt anlegen oder auf „Festgestellt“ setzen.', 'error'); return; }
    const amount = { payment: x.missing_cents, transfer: lies?.balance_cents, refund: x.payable_cents, offset: claims[0]?.open_cents, guarantee_in: x.target_cents, guarantee_out: x.balance_cents,
      guarantee_call: claims[0] && Math.min(claims[0].open_cents, x.balance_cents) }[kind];
    const planned = x.bank_account || '';
    const source = lies?.account || '';
    const into = kind === 'transfer' ? (planned === source ? '' : planned) : kind === 'interest' ? source || planned : planned;
    const options = accounts.items.map((a) => ({ value: a.number, label: `${a.label}, ${a.iban_short}` }));
    const none = [{ value: '', label: 'Kein Konto gewählt' }, ...options];
    const fields = FIELDS[kind];
    PropForm.open({ object: 'deposit_movement', title: `${TITLES[kind]} · ${x.number}`, submitLabel: 'Buchen',
      preset: { deposit: x.number, kind }, hide: Object.keys(schema.objects.deposit_movement.fields).filter((n) => !fields.includes(n)),
      initial: { amount_cents: amount || null, booked_on: today(), from_account: fields.includes('from_account') ? source : '', to_account: fields.includes('to_account') ? into : '', claim: claims[0]?.number || '' },
      options: { from_account: none, to_account: none, ...(onClaim ? { claim: claims.map((c) => ({ value: c.number, label: `${c.labels.reason}, offen ${euro(c.open_cents)}` })) } : {}) },
      onDone: reload }).catch(fail);
  }

  function reverse(m, reload) {
    BHModal.open({ title: 'Bewegung stornieren', danger: true, submitLabel: 'Stornieren',
      body: `<p>${esc(`${m.number}: ${m.labels.kind} über ${euro(m.amount_cents)} stornieren? Es entsteht eine Gegenbuchung mit heutigem Datum; die Bewegung selbst bleibt stehen.`)}</p>`,
      onSubmit: async () => { await PropApi.reverse(m.number, {}); Toast.show('Storniert', 'success'); await reload(); } });
  }

  return { open, reverse };
})();
