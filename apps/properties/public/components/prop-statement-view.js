'use strict';
/**
 * Draws what the statement dialog shows: head, stepper, the current step, the document and the one main button.
 * d: { m: state, shell, ctx, el(selector), render() }
 */
window.PropStatementView = (() => {
  const { esc } = PropUI;
  const { fill, button, note } = PropLayout;

  // what goes behind the letter can change until a letter is released, and again for a new version
  const editable = (m) => !m.viewing && !!m.status && (!m.p.released || !m.status.letter || m.newLetter);
  const counted = (m) => (m.status?.attachments && !editable(m) ? m.status.letter?.attachments : m.status?.attachments) || [];
  const pages = (m) => (editable(m) ? (m.letter.seen()?.mode === 'draft' ? m.letter.seen().pages : null) : m.status?.letter?.pages);

  /** How many pages each enclosure has; asked again when the list changes. */
  function enclosures(d) {
    const { m } = d; const released = editable(m) ? '' : '?released=1';
    const key = JSON.stringify([m.status.statement, released, counted(m)]);
    if (m.encKey === key) return;
    m.encKey = key; m.enclosures = null;
    PropLetter.call('GET', `/api/statements/${encodeURIComponent(m.status.statement)}/enclosures${released}`)
      .then((r) => { if (d.m === m && m.encKey === key) { m.enclosures = r; d.render(); } }).catch(() => {});
  }

  /** The first page of an enclosure in the letter; 0 while the pages are not known. */
  function pageOf(m, i) {
    const counts = counted(m).map((a) => m.enclosures?.items.find((x) => x.document_ref === a.document_ref)?.count);
    if (!pages(m) || counts.some((n) => !n)) return 0;
    const sum = (list) => list.reduce((s, n) => s + n, 0);
    return pages(m) - sum(counts) + sum(counts.slice(0, i)) + 1;
  }

  /** → the address of a step of what is shown */
  function address(m, step) {
    const number = m.viewing ? m.viewing.number : m.p.statement?.number || m.p.corrects;
    const q = [step && `step=${step}`, m.fromDispatch && m.newLetter && 'letter=new'].filter(Boolean).join('&');
    return `${number ? PropPaths.statement(number) : PropPaths.statement(m.agreement, m.year)}${q ? `?${q}` : ''}`;
  }

  /** The one main button of the step. */
  function main(m, f, off) {
    const { p, viewing, status, step } = m;
    if (viewing) return viewing.latest.status === 'draft' ? `<a class="bh-btn" href="${esc(PropPaths.statement(viewing.latest.number))}">Zurück zum Entwurf</a>` : '';
    if (p.cancelled) return button('go', 'correct', 'Neue Abrechnung erstellen');
    if (step === 'check' && f.open) return button('step', 'attachments', 'Weiter zu Anlagen', true);
    if (step === 'check') return !f.released && !f.saved ? button('go', 'save', 'Als Entwurf speichern') : button('step', 'attachments', 'Weiter zu Anlagen');
    if (step === 'attachments' && m.attachment) return button('step', 'approve', 'Weiter zur Freigabe', true);
    if (step === 'attachments') return button('step', 'approve', 'Weiter zur Freigabe', !!off.approve.off);
    if (f.letter) return button('step', 'send', 'Weiter zum Verschicken');
    const label = m.pending ? `Freigeben und in Sendung ${m.pending} übernehmen` : !f.released ? 'Freigeben' : status?.letter ? 'Neue Brieffassung freigeben' : 'Brief freigeben';
    return button('go', 'approve', m.busy ? 'Gibt frei …' : label, m.busy || f.blocked || !m.letter.ready());
  }

  function approvePane(m, f) {
    if (f.letter) return PropApprove.done(m.status);
    const seen = m.letter.seen();
    const said = m.notice ? PropUI.hint(m.notice, 'warning') : '';
    const state = f.released && m.status ? `<p class="pr-muted" data-letter-state>${esc(PropLetter.state(m.status))}</p>` : '';
    if (seen?.mode !== 'draft') return `${said}${state}${m.letter.failed() ? PropUI.hint(m.letter.failed(), 'blocking') : note('Der Brief wird geprüft …')}`;
    return `${said}${state}${PropApprove.view(m.p, m.status, seen, m.letter.creditMode())}`;
  }

  function replaced(m) {
    const { viewing, p } = m;
    if (!viewing) return p.cancelled ? note('Die Abrechnung ist storniert.') : '';
    const { latest, newest } = viewing;
    const to = (n) => `<a class="pr-link" href="${esc(PropPaths.statement(n))}">${esc(n)}</a>`;
    return `<p class="pr-hint is-warning">${newest.number === viewing.number ? `Korrektur in Arbeit: ${to(latest.number)}. Diese Fassung gilt, bis die Korrektur freigegeben ist.` : `${newest.cancelled ? 'Storniert durch' : 'Ersetzt durch'} ${to(newest.number)}`}</p>`;
  }

  function render(d) {
    const { m, shell, el } = d;
    if (!m?.p) return;
    const { p, viewing, status } = m;
    // a line that is no longer drawn (draft discarded, repairs only) cannot stay open
    if (m.form && !(PropStatementItems.editable(p, m) && (m.form.number === null || PropStatementItems.all(m).some((i) => i.number === m.form.number)))) m.form = null;
    if (m.attachment && !(editable(m) && status.attachments.some((a) => a.document_ref === m.attachment))) m.attachment = null;
    const steps = !viewing && !p.cancelled;
    const off = PropSteps.info(m);
    if (!steps) m.step = null; else if (!m.step || off[m.step].off) m.step = PropSteps.start(m);
    const { step } = m;
    const f = PropSteps.facts(m);
    history.replaceState(history.state, '', address(m, step));
    shell.head.innerHTML = PropSteps.head(m);
    el('[data-steps]').hidden = !steps;
    fill(el('[data-steps]'), steps ? PropSteps.stepper(m, step) : '');
    el('[data-title]').textContent = steps ? PropSteps.TITLES[step] : viewing ? 'Frühere Fassung' : 'Storniert';
    el('[data-lead]').textContent = steps ? PropSteps.lead(m, step) : '';
    const shown = steps ? [step] : ['message', 'check'];
    for (const name of PropLayout.PANES) el(`[data-pane="${name}"]`).hidden = !shown.includes(name);

    m.hintsOpen = !!el('[data-hints]')?.open;
    fill(el('[data-problems]'), steps ? PropApprove.problems(m.letter.seen()) : '');
    fill(el('[data-result]'), PropStatementCheck.result(p, m));
    PropItemEdit.hydrate(el('[data-result]'), m);
    el('[data-inputs]').hidden = p.released || !!viewing;
    el('[data-only]').checked = m.repairs;
    fill(el('[data-pane="message"]'), replaced(m));

    m.letter.sync(p, { viewing, status, mode: status?.letter && !m.newLetter ? 'letter' : 'draft' });
    if (step === 'attachments') {
      if (status) enclosures(d);
      const weg = new Set((m.receipts?.receipts || []).filter((r) => r.kind === 'weg').map((r) => r.document_ref));
      const blocked = off.approve.off ? PropUI.hint(off.approve.off, 'blocking') : '';
      fill(el('[data-pane="attachments"]'), `${PropAttach.view({ status, editable: editable(m), enclosures: m.enclosures, pages: pages(m), weg, pageOf: (i) => pageOf(m, i), shown: m.shown, editing: m.attachment })}${blocked}`);
    }
    if (step === 'approve') { fill(el('[data-pane="approve"]'), approvePane(m, f)); m.letter.credit(el('[data-credit]')); }
    let send = null;
    if (step === 'send') {
      send = PropSendStep.view(m, status && m.letter.seen(), d.ctx.nextOpen());
      fill(el('[data-pane="send"]'), m.letter.failed() ? PropUI.hint(m.letter.failed(), 'blocking') : send.html);
    }
    m.papers.show(step || 'send');

    el('[data-back]').hidden = !steps || step === PropSteps.KEYS[0] || !!m.attachment;
    fill(el('[data-menu]'), PropLayout.menu(PropSteps.menu(m)));
    fill(el('[data-main]'), send ? send.main : main(m, f, off));
    // what was focused may have been drawn anew: the focus stays in the dialog, at its title
    const title = el('#bh-rm-title'); title.tabIndex = -1;
    if (document.activeElement === shell.el || document.activeElement === document.body) title.focus({ preventScroll: true });
  }

  return { render, address, pageOf, counted };
})();
