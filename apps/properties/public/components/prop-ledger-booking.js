'use strict';
/**
 * „Buchung erfassen“, one dialog for every kind, a payment by hand included. Before saving one line says what happens to the
 * balance; the server works it out (dry_run), so it is the same calculation as the booking itself.
 */
window.PropLedgerBooking = (() => {
  const { euro, today } = PropUI;
  const F = PropLedgerFields; const UI = PropLedgerUI;
  const KINDS = [
    ['payment', 'Zahlung von Hand', 'Geld, das nicht über das Mietkonto kam: Plattform, bar oder Überweisung.'],
    ['reduction', 'Mietminderung', 'Gutschrift je Monat, als Betrag oder als Prozent der Bruttomiete; die Miete selbst bleibt stehen.'],
    ['utility_back', 'Nebenkosten-Nachzahlung', 'Forderung aus einer Abrechnung außerhalb der App; freigegebene bucht die App selbst.'],
    ['utility_credit', 'Nebenkosten-Guthaben', 'Gutschrift aus einer Abrechnung außerhalb der App.'],
    ['small_repair', 'Kleinreparatur', 'Reparatur, die der Mieter nach der Klausel trägt.'],
    ['tenant_repair', 'Vom Mieter ausgelegte Reparatur', 'Gutschrift für eine Rechnung, die der Mieter bezahlt hat.'],
    ['damage', 'Schaden', 'Forderung für einen vom Mieter verursachten Schaden.'],
    ['electricity', 'Stromkosten', 'Forderung für Strom.'], ['cleaning', 'Reinigung', 'Forderung für eine Reinigung.'], ['keys', 'Schlüssel', 'Forderung für Schlüssel.'],
    ['dunning_fee', 'Mahnkosten', 'Forderung für eine Mahnung. Verschickt wird nichts.'], ['return_debit_fee', 'Rücklastschriftgebühr', 'Gebühr der Bank für eine geplatzte Lastschrift.'],
    ['other_claim', 'Sonstige Forderung', 'Alles andere, was der Mieter zahlen soll.'],
    ['refund', 'Erstattung', 'Gutschrift, die dem Mieter zusteht.'], ['goodwill', 'Kulanz', 'Freiwillige Gutschrift.'],
    ['waiver', 'Erlass', 'Offene Forderung ganz oder teilweise streichen.'], ['other_credit', 'Sonstige Gutschrift', 'Alles andere zugunsten des Mieters.'],
    ['deposit_offset', 'Verrechnung mit der Kaution', 'Eine im Kautionskonto gebuchte Verrechnung hier wirksam machen.'],
    ['installments', 'Ratenzahlung', 'Eine offene Forderung oder den ganzen Rückstand auf Raten verteilen; die Summe bleibt gleich.'],
  ];
  const CLAIMS = 'utility_back small_repair damage electricity cleaning keys dunning_fee return_debit_fee other_claim';
  const CREDITS = 'utility_credit tenant_repair refund goodwill waiver other_credit deposit_offset';
  const plus = (days) => new Date(Date.parse(`${today()}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  const lastDay = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);

  function body(a) {
    const d = (iso) => F.date(iso);
    return `${F.select('type', 'Art')}<p class="pr-muted" data-about></p>
      ${F.select('direction', 'Richtung', 'payment')}${F.select('method', 'Zahlweg', 'payment')}${F.select('purpose', 'Zweck', 'payment')}
      ${F.select('item', 'Forderung', 'waiver refund goodwill other_credit')}${F.select('plan', 'Was in Raten', 'installments')}
      ${F.input('year', 'Abrechnungsjahr', { types: 'utility_back utility_credit', mode: 'numeric', value: String(Number(today().slice(0, 4)) - 1) })}
      ${F.input('movement', 'Verrechnung im Kautionskonto', { types: 'deposit_offset', hint: 'KB-0001' })}
      ${F.input('amount', 'Betrag in Euro', { types: `payment ${CLAIMS} ${CREDITS}`, mode: 'decimal' })}
      ${F.input('fee', 'Gebühr der Plattform', { types: 'payment', mode: 'decimal' })}
      ${F.select('unit', 'Minderung in', 'reduction')}${F.input('size', 'Höhe je Monat', { types: 'reduction', mode: 'decimal' })}
      ${F.input('from', 'Ab Monat', { types: 'reduction', value: UI.month(today().slice(0, 7)), hint: 'MM.JJJJ' })}${F.input('to', 'Bis Monat (leer: bis auf Weiteres)', { types: 'reduction', hint: 'MM.JJJJ' })}
      ${F.select('disputed', 'Stand', 'reduction')}
      ${F.input('rate', 'Rate in Euro', { types: 'installments', mode: 'decimal' })}${F.input('first', 'Erste Rate am', { types: 'installments', value: d(plus(14)) })}
      ${F.input('date', 'Datum', { types: `payment ${CLAIMS} ${CREDITS}`, value: d(today()) })}
      ${F.input('due', 'Fällig am', { types: CLAIMS, value: d(plus(14)) })}
      ${F.input('reason', 'Grund', { types: 'reduction waiver utility_back utility_credit' })}
      ${F.input('override', 'Grund für die Buchung trotz Warnung', { types: 'small_repair reduction' })}
      ${F.input('text', 'Text im Konto (freiwillig)', { types: `payment ${CLAIMS} ${CREDITS}` })}
      ${F.input('document', 'Beleg, DMS-Nummer (freiwillig)', { types: `payment reduction ${CLAIMS} ${CREDITS}`, hint: 'D000001' })}
      ${F.input('case', 'Vorgang (freiwillig)', { types: 'small_repair reduction', hint: 'V…' })}
      <p class="ld-effect" data-effect role="status"></p>`;
  }

  /** The body the server takes, from the fields of the chosen kind. */
  function collect(form, values, items) {
    const type = values.type;
    const opt = (name) => F.text(form, name) || undefined;
    if (type === 'payment') {
      return { booked_on: F.day(form, 'date'), amount_cents: F.cents(form, 'amount'), direction: values.direction, method: values.method, purpose: values.purpose,
        fee_cents: values.method === 'platform' ? F.cents(form, 'fee') : undefined, text: opt('text'), document_ref: opt('document') };
    }
    const b = { type, document_ref: opt('document') };
    if (type === 'installments') return { type, ...(values.plan === 'all' ? { items } : { item: values.plan || undefined }), installment_cents: F.cents(form, 'rate'), first_due_on: F.day(form, 'first') };
    if (type === 'reduction') {
      const to = F.month(form, 'to'); const from = F.month(form, 'from');
      const inEuro = values.unit === 'euro';
      const percent = inEuro ? '' : F.text(form, 'size').replace('%', '').replace(',', '.');
      return { ...b, case_ref: opt('case'), reason: opt('reason'), from: from && `${from}-01`, to: to && lastDay(to), monthly_cents: inEuro ? F.cents(form, 'size') : undefined, percent: percent || undefined, disputed: values.disputed === 'yes', override_reason: opt('override') };
    }
    Object.assign(b, { date: F.day(form, 'date'), amount_cents: F.cents(form, 'amount'), text: opt('text') });
    if (CLAIMS.split(' ').includes(type)) b.due_on = F.day(form, 'due');
    if (type.startsWith('utility_')) Object.assign(b, { year: opt('year'), reason: opt('reason') });
    if (type === 'small_repair') Object.assign(b, { case_ref: opt('case'), override_reason: opt('override') });
    if (type === 'waiver') b.reason = opt('reason');
    if (['waiver', 'refund', 'goodwill', 'other_credit'].includes(type)) b.item = values.item || undefined;
    if (type === 'deposit_offset') b.movement = opt('movement');
    return b;
  }

  function open({ data: a, done, onOpen }) {
    const key = `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const values = { unit: 'percent' };
    const claims = a.open.filter((x) => x.item);
    const items = claims.map((x) => ({ value: x.item, label: `${x.label} ${UI.month(x.month)}: ${euro(x.open_cents)} offen` }));
    // everything overdue without a plan yet, offered as one plan
    const late = [...new Set(claims.filter((x) => x.overdue && !x.instalment).map((x) => x.item))];
    const lateCents = claims.filter((x) => late.includes(x.item)).reduce((s, x) => s + x.open_cents, 0);
    const plans = [...(late.length > 1 ? [{ value: 'all', label: `Ganzer Rückstand: ${late.length} Posten, ${euro(lateCents)}` }] : []), ...items];
    let timer = null; let ticket = 0;

    async function effect(form) {
      const out = form.querySelector('[data-effect]'); const mine = ++ticket; const before = a.summary.balance_cents;
      const say = (after) => `Saldo: ${UI.balance(before)}, danach ${UI.balance(after)}.`;
      try {
        const body = collect(form, values, late);
        // nothing to work out yet: no request
        const enough = body.amount_cents || body.monthly_cents || body.percent || body.installment_cents || (values.type !== 'installments' && body.item) || body.movement;
        if (!enough) { out.textContent = 'Der Saldo danach steht hier, sobald ein Betrag eingetragen ist.'; return; }
        if (values.type === 'payment') {
          out.textContent = body.purpose === 'deposit' ? `Saldo bleibt ${UI.balance(before)} (nur Vermerk zur Kaution).` : say(before + (body.direction === 'out' ? body.amount_cents : -body.amount_cents));
          return;
        }
        // a reason or text not typed yet does not change the balance
        const r = await PropLedgerApi.book(a.agreement, { ...body, reason: body.reason || (/^(reduction|waiver|utility_)/.test(values.type) ? 'Vorschau' : undefined), text: body.text || (values.type.startsWith('other_') ? 'Vorschau' : undefined), dry_run: true });
        if (mine !== ticket) return;
        out.textContent = values.type === 'installments' ? `${r.parts ? PropLedgerBlocks.planText(r.parts) : ''} Saldo bleibt ${UI.balance(before)}; nur die Fälligkeiten ändern sich.` : say(r.balance_after_cents);
      } catch (e) { if (mine === ticket) out.textContent = `Noch keine Vorschau: ${e.message}`; }
    }

    return BHModal.open({ title: 'Buchung erfassen', submitLabel: 'Buchen', body: body(a),
      onOpen: (dialog) => {
        onOpen(dialog);
        const form = dialog.querySelector('form');
        const later = () => { clearTimeout(timer); timer = setTimeout(() => effect(form), 250); };
        const show = () => {
          form.querySelectorAll('[data-for]').forEach((f) => { f.hidden = !f.dataset.for.split(' ').includes(values.type); });
          form.querySelector('[data-about]').textContent = KINDS.find((k) => k[0] === values.type)[2];
          form.querySelector('[data-field="override"]').hidden = true;
          later();
        };
        F.selects(dialog, values, {
          type: { label: 'Art', searchable: true, options: KINDS.map(([value, label]) => ({ value, label })) },
          direction: { label: 'Richtung', options: [{ value: 'in', label: 'Eingang' }, { value: 'out', label: 'Auszahlung an den Mieter' }] },
          method: { label: 'Zahlweg', options: [{ value: 'transfer', label: 'Überweisung' }, { value: 'platform', label: 'Plattform' }, { value: 'cash', label: 'Bar' }] },
          purpose: { label: 'Zweck', options: [{ value: 'rent', label: 'Miete und Forderungen' }, { value: 'deposit', label: 'Kaution (nur Vermerk)' }] },
          item: { label: 'Forderung', options: [{ value: '', label: 'Keine bestimmte' }, ...items] },
          plan: { label: 'Was in Raten', options: plans.length ? plans : [{ value: '', label: 'Nichts offen' }] },
          unit: { label: 'Minderung in', options: [{ value: 'percent', label: 'Prozent der Bruttomiete' }, { value: 'euro', label: 'Euro je Monat' }] },
          disputed: { label: 'Stand', options: [{ value: 'no', label: 'Anerkannt' }, { value: 'yes', label: 'Strittig, unter Vorbehalt' }] },
        }, (name) => (name === 'type' ? show() : later()));
        form.addEventListener('input', later);
        show();
      },
      onSubmit: async (form) => {
        const input = collect(form, values, late);
        if (values.type === 'payment') {
          if (!input.amount_cents) throw Object.assign(new Error('Betrag: fehlt'), { field: 'amount' });
          const body = { ...input, agreement: a.agreement, external_key: key };
          try { await PropLedgerApi.pay(body); } catch (e) {
            if (e.data?.code !== 'possible_duplicate') throw e;
            // the same amount a few days apart: ask before it counts twice
            return { next: { title: 'Zweite Zahlung?', body: `<p>${PropUI.esc(e.message)}</p>`, submitLabel: 'Trotzdem buchen',
              onSubmit: async () => { await PropLedgerApi.pay({ ...body, confirm_duplicate: true }); done(); Toast.show('Gebucht', 'success'); } } };
          }
        } else {
          try { await PropLedgerApi.book(a.agreement, { ...input, external_key: key }); } catch (e) {
            if (['repair_warning', 'reduction_overlap'].includes(e.data?.code)) { form.querySelector('[data-field="override"]').hidden = false; e.field = 'override'; }
            else if (e.message.startsWith('Grund:')) e.field = 'reason';
            throw e;
          }
        }
        done(); Toast.show('Gebucht', 'success');
        return undefined;
      } });
  }

  return { open };
})();
