'use strict';
/**
 * „Prüfen und verschicken“: the whole letter, the e-mail, who gets it and the hints in one window. The one click releases exactly
 * what is shown and hands it to BH Versand; there the same confirmation as for statements sends it. A retry hands over the same
 * shipment again, BH Versand sends each way only once.
 */
window.PropAdjustSend = (() => {
  const LEGAL = 'Vor dem ersten Schreiben dieser Art rechtlich gegenlesen lassen.';
  const box = (title, inner) => `<section class="pr-box"><h3>${title}</h3>${inner}</section>`;

  /** Entered once, and only when BH Versand reports the whole shipment as out (as the daily run does). */
  async function record(x) {
    const s = await PropSend.api('GET', PropSend.one(x.shipment));
    const sent = s.deliveries.filter((d) => d.state === 'gesendet' || d.state === 'zugestellt');
    if (!['Versendet', 'Zugestellt'].includes(s.status) || !sent.length) return false;
    const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin', dateStyle: 'short' }).format(new Date(sent.map((d) => d.sent_at).sort()[0]));
    await PropAdjustApi.act(x.number, 'sent', { version: x.version, sent_on: day });
    return true;
  }

  /** The confirmation of BH Versand with ways and costs; afterwards the run is followed to its end. */
  function confirm(shipment, context, number, expected) {
    return PropSending.confirm(shipment, { title: 'Schreiben verschicken', lead: 'So geht das Schreiben raus.', expected, onClose: () => {},
      onStarted: async (run) => {
        try {
          const problem = await PropSend.watch(run, context.alive);
          if (problem) Toast.show(problem, 'error');
          if (await record(await PropAdjustApi.detail(number))) { Toast.show('Verschickt', 'success'); await context.app.reload(); context.app.go(`${PropAdjustUI.BASE}/${number}`, true); return; }
          const open = PropSend.summary(await PropSend.api('GET', PropSend.one(shipment))).lines.filter((l) => l.tone !== 'ok').map((l) => l.text);
          if (open.length) Toast.show(`Noch nicht vollständig versendet. ${open.join(' ')}`, 'error');
          await context.changed();
        } catch (e) { Toast.show(e.message, 'error'); await context.changed(); }
      } });
  }

  async function draw(x, context) {
    const { rm, app, alive, under } = context;
    const { esc, hint } = PropUI;
    rm.head.innerHTML = `<h2 id="bh-rm-title">Prüfen und verschicken</h2><p class="pr-muted">${esc(`${x.number} · ${x.type_label} · ${x.tenants}`)}</p>`;
    rm.body.innerHTML = `<div class="ad-body">${AppShell.skeleton('cards')}</div>`;
    rm.foot.innerHTML = '';
    let p; let ship = null;
    try {
      p = await PropAdjustApi.preview(x.number);
      if (p.released && !p.stuck && x.shipment) ship = await PropSend.load(x.shipment).catch((e) => ({ error: e.message, number: x.shipment }));
      // sent in BH Versand but not yet entered here (page was closed during the run)
      if (ship?.kind === 'sent' && x.status === 'checked' && (await record(x))) { await context.changed(); app.go(under, true); return; }
    } catch (e) {
      if (!alive()) return;
      rm.body.innerHTML = `<div class="ad-body">${hint(e.message, 'blocking')}</div>`;
      rm.foot.innerHTML = '<button type="button" class="bh-btn" data-back>Zurück</button>';
      rm.foot.onclick = () => app.go(under, true);
      return;
    }
    if (!alive()) return;
    const c = p.content;
    if (p.stuck) {
      rm.body.innerHTML = `<div class="ad-body"><div class="pr-hints">${hint(`Ein Teil der Sendung ${x.shipment} ist schon raus, ein Teil nicht, und die Freigabe stammt aus einem früheren Monat.`, 'blocking')}</div>
        <ul class="ad-lines"><li>Haben alle Mieter die E-Mail: den Zugang eintragen.</li><li>Sonst: verwerfen und neu beginnen. Wer die E-Mail schon hat, wird informiert.</li></ul><p><a class="pr-link" href="/dispatch/s/${esc(x.shipment)}">Sendung ${esc(x.shipment)} in BH Versand</a></p></div>`;
      rm.foot.innerHTML = '<button type="button" class="bh-btn" data-back>Zurück</button><div class="ad-more"><button type="button" class="bh-btn" data-do="discard">Verwerfen</button></div><button type="button" class="bh-btn bh-btn-primary" data-do="receipt">Zugang eintragen</button>';
      rm.foot.onclick = (e) => {
        if (e.target.closest('[data-back]')) { app.go(under, true); return; }
        const b = e.target.closest('[data-do]');
        if (b) app.go(`${under}?modal=${b.dataset.do}`);
      };
      return;
    }
    const problems = p.problems.map((t) => hint(t, 'blocking')).join('');
    const notes = [...p.hints.map((t) => hint(t, 'info')), ['comparable', 'modernization'].includes(x.type) ? hint(LEGAL, 'warning') : ''].join('');
    const card = p.released && x.shipment ? PropSend.card(ship, { shipment: x.shipment }) : null;
    const people = c.recipients.map((r) => `<li><strong>${esc(r.name)}</strong><span class="pr-muted">${esc([r.street && `${r.street}, ${r.zip} ${r.city}`, r.email || 'keine E-Mail-Adresse'].filter(Boolean).join(' · '))}</span></li>`).join('');
    const letter = p.problems.length ? '<p class="pr-muted">Der Brief entsteht, sobald nichts mehr fehlt.</p>'
      : `<a class="bh-btn" href="/properties/api/rent-adjustments/${esc(x.number)}/letter.pdf" target="_blank" rel="noopener">PDF öffnen</a><div class="ad-pdf" data-pdf></div>`;
    rm.body.innerHTML = `<div class="ad-body ad-send">${problems || notes || card ? `<div class="ad-full pr-hints">${problems}${notes}${card ? card.info : ''}</div>` : ''}
      <div>${box('Brief', letter)}</div>
      <div class="ad-side">${box('Empfänger', `<ul class="ad-lines">${people}</ul>`)}${p.problems.length ? '' : box('E-Mail', `<p><span class="pr-muted">Betreff</span> <strong>${esc(c.subject)}</strong></p><div class="ad-mail">${esc(c.body)}</div><p class="pr-muted">Im Anhang: der Brief als PDF. Die Signatur kommt beim Senden dazu.</p>`)}</div></div>`;
    const at = rm.body.querySelector('[data-pdf]');
    if (at) PropLetterView.mountPdf(at, { title: `Mietanpassung ${x.number}`, url: `/properties/api/rent-adjustments/${x.number}/letter.pdf` });

    const ready = card ? card.action === 'send' : !p.problems.length;
    const label = !p.released ? 'Freigeben und weiter zum Versand' : x.shipment ? 'Weiter zum Versand' : 'An BH Versand übergeben';
    const before = ready && !p.released ? '<p class="pr-muted ad-foot-note">Der Brief wird damit festgeschrieben. Versandweg und Kosten werden im nächsten Schritt bestätigt, vorher geht nichts raus.</p>' : '';
    rm.foot.innerHTML = `${before}<button type="button" class="bh-btn" data-back>Zurück</button>${ready ? `<button type="button" class="bh-btn bh-btn-primary" data-go${card && card.off ? ' disabled' : ''}>${label}</button>` : card?.action || ''}`;
    rm.foot.onclick = async (e) => {
      if (e.target.closest('[data-back]')) { app.go(under, true); return; }
      const button = e.target.closest('[data-go]');
      if (!button) return;
      button.disabled = true;
      try {
        let shipment = x.shipment;
        if (!p.released || !shipment) shipment = (await PropAdjustApi.act(x.number, 'send', p.released ? { version: p.version } : { version: p.version, fingerprint: p.fingerprint })).shipment;
        await confirm(shipment, context, x.number, c);
        if (!x.shipment) await context.changed(); else button.disabled = false;
      } catch (err) {
        Toast.show(err.message, 'error');
        await context.changed();
      }
    };
  }

  return { draw };
})();
