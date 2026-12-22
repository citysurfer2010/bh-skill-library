'use strict';
/** The statement dialog: its styles, its head, the three steps with their one main button and the menu of what is rarely needed. */
window.PropSteps = (() => {
  const { esc, date, badge } = PropUI;
  const CSS = `
.pr-nk { display: grid; grid-template-columns: minmax(0, 1fr) minmax(300px, 380px); min-height: 100%; }
.pr-nk-main { display: flex; flex-direction: column; gap: 14px; min-width: 0; padding: 16px 24px 24px; }
.pr-nk-side { display: flex; flex-direction: column; gap: 14px; min-width: 0; padding: 16px 20px 24px; border-left: 1px solid var(--bh-border); background: var(--bh-panel-bg, var(--bh-surface)); }
.pr-nk-side > *, .pr-nk-main > * { min-width: 0; }
.pr-nk [hidden], .pr-nk-head [hidden], .pr-nk-menu[hidden] { display: none !important; }
.pr-nk-side h3 { margin: 0; font-size: 13px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--bh-muted); }
.pr-nk-side p, .pr-nk-main p { margin: 0; }
.pr-nk-head h2 { margin: 0; font-size: 18px; line-height: 1.3; overflow-wrap: anywhere; }
.pr-nk-line { display: flex; flex-wrap: wrap; align-items: baseline; column-gap: 16px; }
.pr-nk-result { font-size: 22px; font-weight: 700; font-variant-numeric: tabular-nums; }
.pr-nk-tabs { display: flex; gap: 4px; margin-top: 6px; }
.pr-nk-tabs button { min-height: 36px; padding: 4px 12px; border: 0; border-bottom: 3px solid transparent; background: none; color: var(--bh-muted); font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.pr-nk-tabs button[aria-selected="true"] { border-bottom-color: var(--bh-primary); color: var(--bh-primary); }
.pr-nk-steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; margin: 0; padding: 0; list-style: none; font-size: 12px; color: var(--bh-muted); }
.pr-nk-steps li { padding-top: 6px; border-top: 4px solid var(--bh-border); }
.pr-nk-steps li.is-done { border-top-color: var(--bh-ok); color: var(--bh-ok); }
.pr-nk-steps li.is-now { border-top-color: var(--bh-primary); color: var(--bh-primary); font-weight: 700; }
.pr-nk-card { display: grid; gap: 10px; }
.pr-nk-card .bh-btn { justify-content: center; min-height: 44px; width: 100%; box-sizing: border-box; display: inline-flex; align-items: center; }
.pr-nk-menu { position: relative; }
.pr-nk-menu > summary { list-style: none; cursor: pointer; display: inline-flex; align-items: center; }
.pr-nk-menu > div { position: absolute; bottom: calc(100% + 8px); left: 0; z-index: 2; display: grid; gap: 6px; width: max-content; max-width: calc(100vw - 32px); padding: 8px; border: 1px solid var(--bh-border); border-radius: var(--bh-radius); background: var(--bh-surface); box-shadow: var(--bh-shadow-md); }
.pr-nk-doc { display: flex; flex-direction: column; gap: 8px; flex: 1; min-height: 0; }
.pr-nk-pdf { width: 100%; min-height: 60vh; flex: 1; border: 1px solid var(--bh-border); border-radius: var(--bh-radius-sm); background: var(--bh-bg-subtle); }
.pr-nk-mail { padding: 8px 10px; border: 1px solid var(--bh-border-light); border-radius: var(--bh-radius-sm); background: var(--bh-surface); font-size: 13px; overflow-wrap: anywhere; }
.pr-nk-mail p, .pr-nk-mail ul { margin: 0 0 8px; }
.pr-nk-mail ul { padding-left: 18px; }
.pr-nk-mail strong { font-weight: 700; }
.pr-nk-mail.is-plain { white-space: pre-wrap; }
@media (max-width: 720px), (max-height: 500px) {
  .pr-nk { display: flex; flex-direction: column; min-height: 0; }
  .pr-nk-side { order: -1; border-left: 0; border-bottom: 1px solid var(--bh-border); padding: 12px; }
  .pr-nk[data-view="doc"] .pr-nk-side { order: 1; border-bottom: 0; border-top: 1px solid var(--bh-border); }
  .pr-nk-main { padding: 12px; }
  .pr-nk-head h2 { font-size: 16px; }
  .pr-nk-result { font-size: 18px; }
}
@media (max-height: 500px) {
  .pr-nk-head { display: flex; flex-wrap: wrap; align-items: center; column-gap: 14px; }
  .pr-nk-head .pr-muted { order: 1; flex: 1 1 260px; min-width: 0; }
  .pr-nk-tabs { order: 2; margin-top: 0; }
  .pr-nk-result { font-size: 16px; }
}
@media (pointer: coarse), (max-width: 720px), (max-height: 500px) { .pr-nk-tabs button { min-height: 44px; } }`;

  function style() {
    if (document.getElementById('pr-nk-css')) return;
    const s = document.createElement('style'); s.id = 'pr-nk-css'; s.textContent = CSS; document.head.appendChild(s);
  }

  /** 0: no step (replaced, cancelled, not computed), 1 release, 2 letter, 3 handover, 4 in BH Versand */
  const stepOf = (p, letter, viewing) => (viewing || p.cancelled ? 0 : !p.released ? 1 : !letter?.letter ? 2 : !letter.letter.shipment ? 3 : 4);

  function stateLabel(p, step, viewing) {
    if (viewing) return ['Ersetzt', 'warn'];
    if (p.cancelled) return ['Storniert', 'bad'];
    if (p.released && p.statement?.done) return ['Erledigt', 'ok'];
    if (step === 1) return p.statement ? ['Entwurf', 'warn'] : ['Noch nicht gespeichert', ''];
    return [{ 2: 'Freigegeben', 3: 'Brief freigegeben', 4: 'An Versand übergeben' }[step], 'ok'];
  }

  function head(p, { step, viewing, view, tabs }) {
    const cents = p.total_cents ?? p.result_cents;
    const [label, tone] = stateLabel(p, step, viewing);
    const tab = (key, text) => `<button type="button" role="tab" data-view="${key}" aria-selected="${view === key}">${text}</button>`;
    return `<div class="pr-nk-head"><h2 id="bh-rm-title">${esc(p.tenant_names || 'Nebenkostenabrechnung')}</h2>
      <span class="pr-muted">${esc([p.address, `${date(p.period_from)} bis ${date(p.period_to)}`, p.statement && !viewing ? p.statement.number : viewing?.number].filter(Boolean).join(' · '))}</span>
      <div class="pr-nk-line"><span class="pr-nk-result" data-result-head>${esc(p.cancelled ? 'Keine Abrechnung' : PropUI.outcome(cents) || 'Keine Abrechnung')}</span><span data-state>${badge(label, tone)}</span></div>
      ${tabs ? `<div class="pr-nk-tabs" role="tablist">${tab('calc', 'Abrechnung')}${tab('doc', 'Vorschau')}</div>` : ''}</div>`;
  }

  function progress(step) {
    const names = ['Abrechnung freigeben', 'Brief freigeben', 'An Versand'];
    return `<ol class="pr-nk-steps" aria-label="Fortschritt">${names.map((n, i) => `<li class="${step > i + 1 ? 'is-done' : step === i + 1 ? 'is-now' : ''}"${step === i + 1 ? ' aria-current="step"' : ''}>${i + 1}. ${n}</li>`).join('')}</ol>`;
  }

  const main = (go, label, off = false) => `<button type="button" class="bh-btn bh-btn-primary" data-go="${go}"${off ? ' disabled' : ''}>${esc(label)}</button>`;
  const to = (number) => PropPaths.statement(number);
  const nkLink = (number) => `<a class="pr-link" href="${esc(to(number))}">${esc(number)}</a>`;

  /** The next step with exactly one main button; a replaced version shows what replaced it instead. */
  function card(p, { step, viewing, view, draftLetter, ready, blocked, letter }) {
    if (viewing) {
      const { latest, newest } = viewing;
      const draft = latest.status === 'draft';
      const valid = newest.number === viewing.number;
      return `<h3>Fassung</h3><p class="pr-hint is-warning">${valid ? `Korrektur in Arbeit: ${nkLink(latest.number)}. Diese Fassung gilt, bis die Korrektur freigegeben ist.` : `${newest.cancelled ? 'Storniert durch' : 'Ersetzt durch'} ${nkLink(newest.number)}`}</p>
        ${draft ? `<a class="bh-btn" href="${esc(to(latest.number))}">Zurück zum Entwurf</a>` : ''}`;
    }
    if (p.cancelled) return `<h3>Nächster Schritt</h3><p class="pr-muted">Die Abrechnung ist storniert.</p>${main('correct', 'Neue Abrechnung erstellen')}`;
    let body = '';
    if (step === 1) {
      body = !p.statement || p.stale ? `${main('save', 'Als Entwurf speichern')}<p class="pr-muted">Erst der gespeicherte Entwurf lässt sich freigeben.</p>`
        : `${main('release', 'Abrechnung freigeben', blocked)}<p class="pr-muted">${blocked ? 'Freigabe gesperrt, siehe Hinweise.' : 'Der Stand wird fest. Es wird nichts versendet.'}</p>`;
    } else {
      const state = letter ? PropLetter.state(letter) : '';
      const action = draftLetter ? main('letter-release', letter?.letter ? 'Neue Brieffassung freigeben' : 'Brief freigeben', !ready)
        : step === 2 ? main(view === 'doc' ? 'letter-release' : 'review', view === 'doc' ? 'Brief freigeben' : 'Brief prüfen und freigeben', view === 'doc' && !ready)
          : step === 3 ? main('send', 'An Versand übergeben')
            : `<a class="bh-btn bh-btn-primary" href="/dispatch/s/${esc(letter.letter.shipment)}">Sendung in BH Versand öffnen</a>`;
      body = `<p class="pr-muted" data-letter-state>${esc(state)}</p>${action}`;
    }
    return `<h3>Nächster Schritt</h3>${body}`;
  }

  function menu(p, { step, viewing, letter }) {
    if (viewing || p.cancelled) return '';
    const item = (go, label, cls = '') => `<button type="button" class="bh-btn ${cls}" data-go="${go}">${esc(label)}</button>`;
    if (step === 1) return p.statement ? item('discard', 'Entwurf verwerfen') : '';
    return `${item('correct', 'Korrektur erstellen')}${item('cancel', 'Stornieren', 'bh-btn-danger')}${letter?.letter ? item('new-letter', 'Neue Brieffassung') : ''}
      ${letter ? `${item('year', `Alle offenen Briefe ${letter.year} übergeben`)}${item('template', 'Vorlagentext')}` : ''}`;
  }

  return { style, stepOf, head, progress, card, menu };
})();
