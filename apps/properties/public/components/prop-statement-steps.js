'use strict';
/** The four steps of a statement: which are done or reachable, where to start, the head, the stepper and the menu. */
window.PropSteps = (() => {
  const { esc, date, badge } = PropUI;
  const KEYS = ['check', 'attachments', 'approve', 'send'];
  const TITLES = { check: 'Berechnung prüfen', attachments: 'Anlagen', approve: 'Freigeben', send: 'Verschicken' };
  const LEADS = { check: 'Vergleiche die Posten mit dem Beleg und sieh die Hinweise an.', attachments: 'Diese Belege werden hinter den Brief geheftet, damit der Mieter die Kosten nachvollziehen kann.',
    approve: 'Sieh die Angaben an. „Freigeben“ speichert Abrechnung und Brief fest, versendet wird dabei nichts.', send: 'So geht der Brief nach der Freigabe an den Mieter.' };

  /** m: the state of the dialog → what the steps depend on */
  function facts(m) {
    const { p, status } = m;
    const released = !!p.released; const letter = released && !!status?.letter && !m.newLetter;
    const saved = !!p.statement && !p.stale;
    // a line being typed or a paper being read: the letter would not be the one that was seen
    const open = m.attachment ? 'Erst die Anlage speichern' : released ? '' : m.form ? 'Erst die Zeile speichern' : m.reading === 'busy' ? 'Beleg wird gelesen' : '';
    const asked = !!m.reading?.problems || (m.receipts?.receipts || []).some((r) => r.paper_note);
    return { released, letter, saved, open, asked, blocked: !released && PropPreview.blocked(p), sent: m.ship?.kind === 'sent' || !!(letter && p.statement?.sent_on) };
  }

  /** What there is to do in this step, in one sentence. */
  function lead(m, step) {
    const f = facts(m);
    if (step !== 'send' || !f.released) return LEADS[step];
    if (m.p.statement.done) return 'Erledigt: Der Brief ist beim Mieter angekommen.';
    if (f.sent || m.p.statement.sent_on) return 'Der Brief ist raus. Es fehlt nur noch, wann er beim Mieter angekommen ist.';
    return f.letter ? 'Prüfe Empfänger und Versandweg. Stimmt alles, unten auf „Jetzt verschicken“.' : LEADS.send;
  }

  /** → { check: { done, off: reason or '' }, … } */
  function info(m) {
    const f = facts(m);
    const save = 'Erst den Entwurf speichern';
    const off = f.open ? { check: m.attachment ? f.open : '', attachments: m.attachment ? '' : f.open, approve: f.open, send: f.open }
      : { check: '', attachments: f.released || f.saved ? '' : save, approve: f.released || (f.saved && !f.blocked) ? '' : f.saved ? 'Freigabe gesperrt' : save, send: f.released || f.saved ? '' : save };
    const done = { check: f.released || (f.saved && !f.blocked && !f.open && !f.asked && m.passed.has('check')), attachments: f.letter || (f.saved && m.passed.has('attachments')), approve: f.letter, send: f.sent };
    return Object.fromEntries(KEYS.map((k) => [k, { done: done[k], off: off[k] }]));
  }

  /** Where the dialog opens when the address names no step it can show. */
  function start(m) {
    const f = facts(m);
    if (f.letter) return 'send';
    return (m.newLetter && f.saved) || f.released ? 'approve' : 'check';
  }

  const CHECK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>';

  function stepper(m, now) {
    const all = info(m);
    const items = KEYS.map((k, i) => {
      const { done, off } = all[k];
      const said = `Schritt ${i + 1}: ${TITLES[k]}${done ? ', erledigt' : ''}${off ? `. ${off}` : ''}`;
      return `<li class="${done ? 'is-done' : ''}"><button type="button" data-step="${k}" aria-label="${esc(said)}" title="${esc(off || TITLES[k])}"${k === now ? ' aria-current="step"' : ''}${off ? ' disabled' : ''}>
        <span class="pr-nk-num">${done ? CHECK : i + 1}</span><span>${esc(TITLES[k])}${off ? `<small>${esc(off)}</small>` : ''}</span></button></li>`;
    }).join('');
    return `<p class="pr-nk-now" aria-hidden="true">Schritt ${KEYS.indexOf(now) + 1} von ${KEYS.length}: ${TITLES[now]}</p><ol>${items}</ol>`;
  }

  function stateLabel(m) {
    const { p, viewing } = m; const f = facts(m);
    if (viewing) return ['Ersetzt', 'warn'];
    if (p.cancelled) return ['Storniert', 'bad'];
    if (p.released && p.statement?.done) return ['Erledigt', 'ok'];
    if (f.sent) return ['Versendet', 'ok'];
    if (f.letter) return ['Brief freigegeben', 'ok'];
    if (p.released) return ['Freigegeben', 'ok'];
    return p.statement ? ['Entwurf', 'warn'] : ['Noch nicht gespeichert', ''];
  }

  function head(m) {
    const { p, viewing } = m;
    const cents = p.total_cents ?? p.result_cents;
    const [label, tone] = stateLabel(m);
    return `<div class="pr-nk-head"><h2 id="bh-rm-title">${esc(p.tenant_names || 'Nebenkostenabrechnung')}</h2>
      <span class="pr-muted">${esc([p.address, `${date(p.period_from)} bis ${date(p.period_to)}`, p.statement && !viewing ? p.statement.number : viewing?.number].filter(Boolean).join(' · '))}</span>
      <span class="pr-nk-result" data-result-head>${esc(p.cancelled ? 'Keine Abrechnung' : PropUI.outcome(cents) || 'Keine Abrechnung')}</span><span data-state>${badge(label, tone)}</span></div>`;
  }

  /** What is rarely needed: → [[action, label, danger]] */
  function menu(m) {
    const { p, viewing, status } = m;
    if (viewing || p.cancelled) return [];
    if (!p.released) return p.statement ? [['discard', 'Entwurf verwerfen', true]] : [];
    return [facts(m).letter && !status.letter.shipment && ['handover', 'Nur übergeben, später senden'], ['correct', 'Korrektur erstellen'], status?.letter && ['new-letter', 'Neue Brieffassung'],
      status && ['year', `Alle offenen Briefe ${status.year} übergeben`], status && ['template', 'Vorlagentext'], ['cancel', 'Stornieren', true]].filter(Boolean);
  }

  return { KEYS, TITLES, lead, facts, info, start, stepper, head, menu };
})();
