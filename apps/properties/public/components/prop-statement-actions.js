'use strict';
/**
 * What the buttons of the statement dialog do.
 * d: { m: state, el(selector), ctx, read(), query(), draw(opts), render(), goStep(step), changed(), anew(), restart(), showDoc(on), link() }
 */
window.PropStatementActions = (() => {
  /** "Freigeben": fixed are exactly the statement and letter that were seen; a waiting shipment gets the new letter, nothing is sent. */
  async function approve(d) {
    const { m } = d; const seen = m.letter.seen();
    if (m.busy || !seen || !m.letter.ready()) return;
    const field = d.el('[name="missing_reason"]'); const reason = field?.value.trim() || '';
    if (field && !reason) { d.el('[data-reason-error]').hidden = false; field.focus(); return; }
    m.busy = true; m.notice = ''; d.render();
    try {
      const open = await PropApprove.release({ p: m.p, s: m.status, v: seen, credit: m.letter.creditMode(), reason, reload: d.anew });
      if (d.m !== m) return;
      if (open) { m.notice = open; await d.anew(); return; }
      const shipment = m.pending;
      Object.assign(m, { newLetter: false, pending: '' });
      await d.anew();
      if (d.m !== m) return;
      if (shipment) {
        try { const out = await m.letter.handOver(); location.assign(`/dispatch/s/${encodeURIComponent(out.shipment)}`); return; } catch (e) { m.notice = `Freigegeben, aber nicht in die Sendung ${shipment} übernommen: ${e.message}`; }
      }
      d.goStep('send');
    } finally { m.busy = false; if (d.m === m) d.render(); }
  }

  const ACTIONS = {
    async save(d) {
      const { m } = d;
      m.over = d.read();
      const out = await PropApi.saveStatement(m.agreement, { ...d.query(), version: m.p.statement?.version });
      Object.assign(m, { pinned: out.statement.number, correcting: false });
      Toast.show('Entwurf gespeichert', 'success');
      await d.changed();
    },
    line: (d) => d.el('[data-item-form]')?.requestSubmit(),
    approve,
    ship: (d) => PropStatementShip.send(d.link()),
    next: (d) => d.ctx.nextOpen()?.(),
    async handover(d) { const out = await d.m.letter.handOver(); Toast.show(out.duplicate ? `Schon übergeben: ${out.shipment}` : `An BH Versand übergeben: ${out.shipment}`, 'success'); await d.changed(); },
    discard: (d) => PropPreview.confirmDiscard(d.m.p, d.restart),
    cancel: (d) => PropPreview.confirmCancel(d.m.p, d.restart),
    async correct(d) { Object.assign(d.m, { correcting: true, over: {}, pinned: null, notice: '', step: null, newLetter: false }); await d.draw({ fill: true }); },
    'new-letter': (d) => { d.m.newLetter = true; if (d.m.step === 'attachments') d.render(); else d.goStep('attachments'); },
    year: (d) => d.m.letter.year(() => d.changed()),
    template: (d) => d.m.letter.template(async () => { d.render(); }),
  };

  async function decide(d, decision) {
    const { m } = d;
    const reason = d.el('[data-reason]').value.trim();
    await PropApi.decideRepairs(m.agreement, { ...m.period, items: [...m.chosen].map((cost_ref) => ({ cost_ref, decision, reason })) });
    m.chosen.clear();
    await d.changed();
  }

  /** Opens the receipt and looks for the amount; the answer stands at the position and above the document. */
  async function find(d, { show: ref, cents, line }) {
    const { m } = d; const above = d.el('[data-doc-note]');
    above.hidden = true;
    d.showDoc(true);
    const out = await m.papers.find(ref, Number(cents));
    if (d.m !== m) return;
    m.found = { [line]: out };
    above.textContent = out.text; above.classList.toggle('is-none', out.none); above.hidden = false;
    d.render();
  }

  return { run: (name, d) => ACTIONS[name](d), decide, find };
})();
