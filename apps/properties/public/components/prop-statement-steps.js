'use strict';
/** The statement dialog: its head, the two steps with their one main button and the menu of what is rarely needed. */
window.PropSteps = (() => {
  const { esc, date, badge } = PropUI;

  /** 0: no step (replaced, cancelled, not computed), 1 release, 2 send, 3 sent */
  const stepOf = (p, letter, viewing, ship) => (viewing || p.cancelled ? 0 : !p.released || !letter?.letter ? 1 : ship?.kind === 'sent' ? 3 : 2);

  function stateLabel(p, step, viewing) {
    if (viewing) return ['Ersetzt', 'warn'];
    if (p.cancelled) return ['Storniert', 'bad'];
    if (p.released && p.statement?.done) return ['Erledigt', 'ok'];
    if (step === 3) return ['Versendet', 'ok'];
    if (step === 2) return ['Brief freigegeben', 'ok'];
    if (p.released) return ['Freigegeben', 'ok'];
    return p.statement ? ['Entwurf', 'warn'] : ['Noch nicht gespeichert', ''];
  }

  function head(p, { step, viewing }) {
    const cents = p.total_cents ?? p.result_cents;
    const [label, tone] = stateLabel(p, step, viewing);
    return `<div class="pr-nk-head"><h2 id="bh-rm-title">${esc(p.tenant_names || 'Nebenkostenabrechnung')}</h2>
      <span class="pr-muted">${esc([p.address, `${date(p.period_from)} bis ${date(p.period_to)}`, p.statement && !viewing ? p.statement.number : viewing?.number].filter(Boolean).join(' · '))}</span>
      <div class="pr-nk-line"><span class="pr-nk-result" data-result-head>${esc(p.cancelled ? 'Keine Abrechnung' : PropUI.outcome(cents) || 'Keine Abrechnung')}</span><span data-state>${badge(label, tone)}</span></div></div>`;
  }

  function progress(step) {
    return `<ol class="pr-nk-steps" aria-label="Fortschritt">${['Freigeben', 'Verschicken'].map((n, i) => `<li class="${step > i + 1 ? 'is-done' : step === i + 1 ? 'is-now' : ''}"${step === i + 1 ? ' aria-current="step"' : ''}>${i + 1}. ${n}</li>`).join('')}</ol>`;
  }

  const main = (go, label, off = false) => `<button type="button" class="bh-btn bh-btn-primary" data-go="${go}"${off ? ' disabled' : ''}>${esc(label)}</button>`;
  const to = (number) => PropPaths.statement(number);
  const nkLink = (number) => `<a class="pr-link" href="${esc(to(number))}">${esc(number)}</a>`;
  const note = (text) => `<p class="pr-muted">${esc(text)}</p>`;

  /**
   * The next step: what to know about it and exactly one main button; a replaced version shows what replaced it instead.
   * → { info, action } (html)
   */
  function card(p, { step, viewing, draftLetter, ready, problems, blocked, letter, ship, notice }) {
    if (viewing) {
      const { latest, newest } = viewing;
      const valid = newest.number === viewing.number;
      return { info: `<p class="pr-hint is-warning">${valid ? `Korrektur in Arbeit: ${nkLink(latest.number)}. Diese Fassung gilt, bis die Korrektur freigegeben ist.` : `${newest.cancelled ? 'Storniert durch' : 'Ersetzt durch'} ${nkLink(newest.number)}`}</p>`,
        action: latest.status === 'draft' ? `<a class="bh-btn" href="${esc(to(latest.number))}">Zurück zum Entwurf</a>` : '' };
    }
    if (p.cancelled) return { info: note('Die Abrechnung ist storniert.'), action: main('correct', 'Neue Abrechnung erstellen') };
    const said = notice ? PropUI.hint(notice, 'warning') : '';
    const credit = letter?.total_cents < 0 ? '<div class="pr-nk-credit"><span class="bh-label">Guthaben</span><div data-credit></div></div>' : '';
    const held = problems ? '<p class="pr-hint is-blocking">Brief gesperrt, siehe Hinweise bei der Berechnung.</p>' : '';
    if (!p.released) {
      if (!p.statement || p.stale) return { info: note('Erst den Entwurf speichern, dann freigeben.'), action: main('save', 'Als Entwurf speichern') };
      return { info: `${said}${blocked ? note('Freigabe gesperrt, siehe Hinweise.') : `${held}${credit}${note('Es wird noch nichts versendet.')}`}`, action: main('approve', 'Freigeben', blocked || !ready) };
    }
    const state = `<p class="pr-muted" data-letter-state>${esc(letter ? PropLetter.state(letter) : '')}</p>`;
    if (draftLetter) return { info: `${said}${state}${held}${credit}`, action: main('approve', letter.letter ? 'Neue Brieffassung freigeben' : 'Brief freigeben', !ready) };
    const sent = PropSend.card(ship, letter.letter);
    return { info: `${said}${state}${sent.info}`, action: sent.action === 'send' ? main('ship', 'Jetzt verschicken', sent.off) : sent.action };
  }

  function menu(p, { step, viewing, letter }) {
    if (viewing || p.cancelled) return '';
    const item = (go, label, cls = '') => `<button type="button" class="bh-btn ${cls}" data-go="${go}">${esc(label)}</button>`;
    if (!p.released) return p.statement ? item('discard', 'Entwurf verwerfen') : '';
    return `${step === 2 && !letter.letter.shipment ? item('handover', 'Nur übergeben, später senden') : ''}${item('correct', 'Korrektur erstellen')}${item('cancel', 'Stornieren', 'bh-btn-danger')}${letter?.letter ? item('new-letter', 'Neue Brieffassung') : ''}
      ${letter ? `${item('year', `Alle offenen Briefe ${letter.year} übergeben`)}${item('template', 'Vorlagentext')}` : ''}`;
  }

  return { stepOf, head, progress, card, menu };
})();
