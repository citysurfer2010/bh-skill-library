'use strict';
/** One adjustment MA-…: what, how much, from when and the next step on top; the calculation in words; one main action per status. */
window.PropAdjustCase = (() => {
  const RULE_KEYS = { comparable: ['cap', 'rent_brake', 'rent_table'], index: ['index_declaration'], modernization: ['effect_modernization', 'effect_modernization_delay'], advance: ['effect_advance'], agreement: [] };
  const EVENT_FIELDS = { termination: 'Kündigungsfrage', rest: 'Verzicht auf den Rest', term: 'Miete im Vertrag', sent_on: 'Verschickt am berichtigt' };

  /** What the pencils open: only as long as no answer is entered. */
  const pencils = (x) => [x.status === 'sent' && 'sent-fix', ['delivered', 'expired', 'effective'].includes(x.status) && !x.consent_on && x.consented_cents == null && 'receipt-fix'].filter(Boolean);

  /** → [[modal, label]] with the main action first (null: nothing to do). */
  function actions(x) {
    const { euro, today } = PropUI;
    const rest = x.rest_closed_at ? [['rest-reopen', 'Verzicht zurücknehmen']] : x.rest_open_cents > 0 ? [['rest', `Auf die übrigen ${euro(x.rest_open_cents)} verzichten`]] : [];
    const discard = ['discard', 'Verwerfen'];
    const undo = x.term ? [['undo', 'Rückgängig machen']] : [];
    const back = pencils(x).includes('receipt-fix') ? [['receipt-back', 'Zugang zurücknehmen']] : [];
    const answer = ['consent', x.status === 'rejected' ? 'Neue Antwort eintragen' : 'Antwort eintragen'];
    // nothing left to decide: the deadline to sue has passed or the claim was given up
    const over = x.rest_closed_at || x.sue_until < today();
    const unanswered = over ? [discard, answer, ...back, ...rest] : [answer, discard, ...back, ...rest];
    const list = {
      proposed: [['send', 'Prüfen und verschicken'], discard],
      checked: x.stuck ? [['receipt', 'Zugang eintragen'], discard] : [['send', x.shipment ? 'Versand ansehen und senden' : 'An BH Versand übergeben'], ['sent', 'Selbst verschickt'], discard],
      sent: [['receipt', 'Zugang eintragen'], ...(x.sentOut ? [] : [['sent-back', 'Versand zurücknehmen']]), discard],
      delivered: x.needs_consent ? [answer, ...back, discard] : [null, ...back, ...undo],
      consented: [null, ...undo], partly_consented: [null, ...rest, ...undo],
      rejected: unanswered, expired: unanswered,
      effective: [null, ...rest, ...back, ...undo],
      discarded: ['comparable', 'index', 'advance'].includes(x.type) ? [null, ['offer', 'Neuen Vorschlag ansehen']] : [null],
    }[x.status];
    // the tenancy ends before it takes effect: nothing leads forward any more, what was entered can still be corrected
    if (x.hold === 'ended') return [discard, ...list.filter((a) => a && ['sent-back', 'receipt-back', 'undo'].includes(a[0]))];
    return x.hold === 'termination' || x.hold === 'late' ? [['termination', 'Kündigung beantworten'], ...list.filter(Boolean)] : list;
  }

  /** Under the amount: what is true in this status, with what it brings. → [big figure, sentence] */
  function headline(x) {
    const { euro, date, today } = PropUI;
    const next = x.consented_cents ?? x.new_cents;
    const diff = Number.isInteger(next) ? next - x.old_cents : 0;
    const gain = diff ? `${euro(Math.abs(diff))} ${diff > 0 ? 'mehr' : 'weniger'} im Monat, ${euro(Math.abs(diff) * 12)} im Jahr` : '';
    const change = PropAdjustUI.change(x);
    if (['rejected', 'expired'].includes(x.status)) return [euro(x.old_cents), `Nicht wirksam: Die Miete bleibt bei ${euro(x.old_cents)}.`];
    if (x.status === 'discarded' || x.hold === 'ended') return [change, `War vorgesehen ab ${date(x.effective_on) || '—'}.`];
    if (['consented', 'partly_consented', 'effective'].includes(x.status)) return [change, [`${x.effective_on <= today() ? 'Gilt seit' : 'Gilt ab'} ${date(x.effective_on)}`, gain].filter(Boolean).join(', ')];
    const consent = x.needs_consent ? 'wenn der Mieter zustimmt' : '';
    return [change, [`Vorgesehen ab ${date(x.effective_on) || '—'}`, gain, consent].filter(Boolean).join(', ')];
  }

  const stamp = (iso) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

  const eventText = (e) => {
    if (e.kind === 'create') return `Vorschlag angelegt: ${e.new_value}`;
    if (e.field === 'status') {
      const [key, note] = String(e.new_value).split(/: (.*)/s);
      const labels = { proposed: 'Vorschlag', checked: 'Freigegeben, nicht verschickt', sent: 'Verschickt', delivered: 'Zugegangen', consented: 'Zugestimmt', partly_consented: 'Teilweise zugestimmt', rejected: 'Abgelehnt', expired: 'Frist abgelaufen', effective: 'Wirksam', discarded: 'Verworfen' };
      return `${labels[key] || key}${note ? `: ${note}` : ''}`;
    }
    return `${EVENT_FIELDS[e.field] || 'Angabe'}: ${e.field === 'sent_on' ? PropUI.date(e.new_value) : e.new_value}`;
  };

  /** The legal sources behind this kind at this place. */
  function sources(x, rules) {
    const { esc, date } = PropUI;
    const list = rules.filter((r) => RULE_KEYS[x.type]?.includes(r.key) && (r.place === '*' || r.place === x.place));
    return list.map((r) => `<li>${esc(r.source)}${r.to ? esc(`, gilt bis ${date(r.to)}`) : ''}${r.uncertain ? ` ${PropUI.badge('Bitte prüfen', 'warn')}` : ''}</li>`).join('');
  }

  const box = (title, inner) => (inner ? `<section class="pr-box"><h3>${title}</h3>${inner}</section>` : '');
  const lines = (list) => (list.length ? `<ul class="ad-lines">${list.map((l) => `<li>${PropUI.esc(l)}</li>`).join('')}</ul>` : '');

  async function draw(x, { rm, at, app, alive }) {
    const { esc, date, euro, facts, hint } = PropUI;
    const { rules } = await PropAdjustApi.list({ limit: 1 });
    // part of an old release may be out: then there are only the two ways out
    if (x.status === 'checked' && x.shipment) x.stuck = !!(await PropAdjustApi.preview(x.number).catch(() => ({}))).stuck;
    // no way back for what BH Versand has sent, or while nobody can tell
    if (x.status === 'sent' && x.shipment) x.sentOut = !!(await PropAdjustApi.sentBack(x.number).catch(() => ({ refusal: true }))).refusal;
    if (!alive()) return;
    rm.head.innerHTML = `<h2 id="bh-rm-title">${esc(x.tenants || x.agreement)}</h2><p class="pr-muted">${esc(`${x.number} · ${x.type_label}${x.unit ? ` · ${x.unit}` : ''} · `)}<a class="pr-link" href="/properties/agreements/${esc(x.agreement)}">${esc(x.agreement)}</a> ${PropAdjustUI.status(x)}</p>`;
    const [figure, line] = headline(x);
    const top = `<section class="ad-top"><p class="ad-amount">${esc(figure)}</p><p>${esc(line)}</p><p class="ad-next"><strong>Nächster Schritt:</strong> ${esc(PropAdjustUI.nextStep(x))}</p></section>`;
    const closed = ['effective', 'discarded'].includes(x.status);
    // the next step already says that the deadline to sue has passed
    const blockers = ['rejected', 'expired'].includes(x.status) && !x.hold ? [] : x.blockers;
    const notes = [...blockers.map((t) => hint(t, 'blocking')), x.consent_hint ? hint(x.consent_hint, 'info') : '', x.paid_new === false ? hint('Die neue Miete ist noch nicht in dieser Höhe eingegangen.') : '', ...(closed ? [] : x.notes).map((t) => hint(t, 'info'))].join('');
    const fix = (name, day, label) => (pencils(x).includes(name) ? { html: `<span class="ad-fix">${esc(date(day))}${PropAdjustUI.pencil(PropAdjustUI.href(x, name), label)}</span>` } : date(day));
    const when = facts([['Verschickt am', fix('sent-fix', x.sent_on, 'Verschickt am bearbeiten')], ['Zugegangen am', fix('receipt-fix', x.received_on, 'Zugegangen am bearbeiten')], ['Zustimmungsfrist', date(x.consent_until)], ['Klage möglich bis', date(x.sue_until)], ['Antwort vom', date(x.consent_on)],
      ['Offener Rest im Monat', x.rest_open_cents ? euro(x.rest_open_cents) : ''], ['Sendung', x.shipment ? { html: `<a class="pr-link" href="/dispatch/s/${esc(x.shipment)}">${esc(x.shipment)}</a>` } : ''],
      ['Begründung', x.justification], ['Beleg (DMS)', x.document_ref], ['Grund des Verwerfens', x.discard_reason],
      ['Brief', x.status === 'discarded' || x.status === 'proposed' ? '' : { html: `<a class="pr-link" href="/properties/api/rent-adjustments/${esc(x.number)}/letter.pdf" target="_blank" rel="noopener">PDF ansehen</a>` }]]);
    const history = `<ul class="ad-lines">${x.events.map((e) => `<li>${esc(`${stamp(e.at)} · ${eventText(e)}`)}<span class="pr-muted">${esc(e.actor_name)}</span></li>`).join('')}</ul>`;
    rm.body.innerHTML = `<div class="ad-body">${top}${notes ? `<div class="pr-hints">${notes}</div>` : ''}${box('So wurde gerechnet', lines(x.lines))}${box('Daten und Unterlagen', when.includes('<div>') ? when : '')}${box('Fundstellen', sources(x, rules) ? `<ul class="ad-lines">${sources(x, rules)}</ul>` : '')}${box('Verlauf', history)}</div>`;
    const [main, ...more] = actions(x);
    const button = ([modal, label], cls) => `<button type="button" class="bh-btn ${cls}" data-do="${modal}">${esc(label)}</button>`;
    const rest = more.filter(Boolean);
    rm.foot.innerHTML = main || rest.length ? `<div class="ad-more">${rest.map((m) => button(m, '')).join('')}</div>${main ? button(main, 'bh-btn-primary') : ''}` : '';
    rm.foot.onclick = (e) => {
      const b = e.target.closest('[data-do]');
      if (b) app.go(b.dataset.do === 'offer' ? `${PropAdjustUI.BASE}/${x.agreement}/${x.type}` : `${PropAdjustUI.BASE}/${at.ref}?modal=${b.dataset.do}`);
    };
  }

  return { draw, actions, pencils };
})();
