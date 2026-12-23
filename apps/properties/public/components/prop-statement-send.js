'use strict';
/** Step „Verschicken“: way, recipients and the whole e-mail; before the release as a preview, after it with the state of delivery. */
window.PropSendStep = (() => {
  const { esc } = PropUI;
  const { note, button } = PropLayout;

  /** m: the state of the dialog; v: the letter as looked at; next(): opens the next open statement, or null. → { html, main } */
  function view(m, v, next) {
    const { p, status, ship } = m;
    const f = PropSteps.facts(m);
    const counts = p.released && !p.cancelled && p.statement;
    const byHand = !!counts && !!p.statement.sent_on && !ship;
    const delivery = counts ? PropDelivery.section(p, f.sent || byHand) : '';
    const deadline = p.statement && !p.statement.received_on ? p.statement.deadline : null;
    const text = v ? `<section data-way>${PropLetterView.ways(v, status, { letter: f.letter ? PropLetter.state(status) : '', deadline })}</section>${v.send.email ? `<section class="pr-send-mail" data-text>${PropLetterView.words(v)}</section>` : ''}` : note('Lädt …');
    const said = m.notice ? PropUI.hint(m.notice, 'warning') : '';
    // a released statement can have gone out by hand, without a letter of the app: delivery and receipt are still recorded
    if (!f.letter) return { html: `${said}${PropUI.hint('Vorschau. Verschickt wird erst nach der Freigabe.', 'info')}${text}${delivery}`, main: button('step', 'approve', 'Zur Freigabe', !!PropSteps.info(m).approve.off) };
    const sent = PropSend.card(ship, status.letter);
    let main = sent.action === 'send' ? button('go', 'ship', 'Jetzt verschicken', sent.off) : sent.action;
    let link = '';
    if (byHand) { sent.info = `<p class="pr-muted">Selbst verschickt am ${esc(PropUI.date(p.statement.sent_on))}.</p>`; main = ''; }
    // once it is out, the way leads on to the next statement; the shipment stays one tap away
    if ((f.sent || byHand) && next) {
      main = button('go', 'next', 'Nächste Abrechnung öffnen');
      if (ship?.number) link = `<p><a class="pr-link" href="/dispatch/s/${esc(ship.number)}">Sendung ${esc(ship.number)} in BH Versand</a></p>`;
    }
    const out = f.sent || byHand;
    return { html: `${said}<section data-shipment>${sent.info}${link}</section>${out ? delivery : ''}${text}${out ? '' : delivery}`, main };
  }

  return { view };
})();
