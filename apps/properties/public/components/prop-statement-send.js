'use strict';
/** Step „Verschicken“: way, recipients and the whole e-mail; before the release as a preview, after it with the state of delivery. */
window.PropSendStep = (() => {
  const { esc } = PropUI;
  const { note, button } = PropLayout;

  /** m: the state of the dialog; v: the letter as looked at; next(): opens the next open statement, or null. → { html, main } */
  function view(m, v, next) {
    const { p, status, ship } = m;
    const f = PropSteps.facts(m);
    const delivery = p.released && !p.cancelled && p.statement ? PropDelivery.section(p) : '';
    const text = v ? `<section data-way>${PropLetterView.ways(v, status)}</section><section data-text>${PropLetterView.words(v)}</section>` : note('Lädt …');
    const said = m.notice ? PropUI.hint(m.notice, 'warning') : '';
    // a released statement can have gone out by hand, without a letter of the app: delivery and receipt are still recorded
    if (!f.letter) return { html: `${said}${PropUI.hint('Vorschau. Verschickt wird erst nach der Freigabe.', 'info')}${text}${delivery}`, main: button('step', 'approve', 'Zur Freigabe', !!PropSteps.info(m).approve.off) };
    const sent = PropSend.card(ship, status.letter);
    let main = sent.action === 'send' ? button('go', 'ship', 'Jetzt verschicken', sent.off) : sent.action;
    let link = '';
    // once it is out, the way leads on to the next statement; the shipment stays one tap away
    if (f.sent && next) {
      main = button('go', 'next', 'Nächste Abrechnung öffnen');
      if (ship?.number) link = `<p><a class="pr-link" href="/dispatch/s/${esc(ship.number)}">Sendung ${esc(ship.number)} in BH Versand</a></p>`;
    }
    return { html: `${said}<p class="pr-muted" data-letter-state>${esc(PropLetter.state(status))}</p><section data-shipment>${sent.info}${link}</section>${f.sent ? delivery : ''}${text}${f.sent ? '' : delivery}`, main };
  }

  return { view };
})();
