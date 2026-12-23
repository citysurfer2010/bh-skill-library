'use strict';
/** Step „Freigeben“: what is about to be fixed, to read, without ticks; and the release of statement and letter in one go. */
window.PropApprove = (() => {
  const { esc, euro, date } = PropUI;
  const enc = encodeURIComponent;
  const CREDIT = { payout: 'Du zahlst es dem Mieter aus. So steht es im Brief.', offset: 'Es wird mit dem Mietrückstand verrechnet. So steht es im Brief.' };
  const row = (name, value) => (value ? `<div><dt>${name}</dt><dd>${value}</dd></div>` : '');

  const block = (title, inner) => (inner ? `<section class="pr-approve"><h4>${title}</h4>${inner}</section>` : '');

  /** What „Freigeben“ says yes to, each with its name. */
  function confirmed(p, credit) {
    const rows = `${row('Guthaben', credit && esc(CREDIT[credit]))}${row('Vorauszahlungen', !p.released && p.scheduled ? 'Abgerechnet wird, was laut Vertrag zu zahlen war (Soll), nicht was wirklich einging.' : '')}
      ${row('CO2-Kosten', !p.released && p.needs_co2_check ? 'Du hast geprüft, dass der Anteil des Vermieters stimmt.' : '')}`;
    return rows.trim() ? block('Das bestätigst du mit „Freigeben“', `<dl class="pr-check-list">${rows}</dl>`) : '';
  }

  /** The other hints; they count as seen with „Freigeben“. */
  function notes(p) {
    if (p.released) return '';
    const seen = p.notices.filter((n) => n.severity !== 'blocking' && !(p.scheduled && /nach Soll/.test(n.text)));
    const said = (list) => list.map((n) => PropUI.hint(n.text, n.severity));
    const warned = said(seen.filter((n) => n.severity === 'warning')).join('');
    const other = said(seen.filter((n) => n.severity !== 'warning'));
    const folded = other.length > 2 ? `<details class="pr-hintfold"><summary>${other.length} Hinweise, gelten mit „Freigeben“ als gesehen</summary>${other.join('')}</details>` : other.join('');
    return `${warned}${folded}`;
  }

  const problems = (v) => (v?.mode === 'draft' ? v.problems.map((t) => PropUI.hint(t, 'blocking')).join('') : '');

  /** s: the letter status; v: the preview the person sees */
  function view(p, s, v, credit) {
    const attached = s.attachments.length ? s.attachments.map((a) => `<div>${esc(`${a.label}${a.pages ? `, S. ${a.pages}` : ''}`)}</div>`).join('') : 'Keine Anlagen';
    const missing = !p.released && p.missing_costs?.length ? `${p.missing_costs.map((t) => PropUI.hint(t, 'blocking')).join('')}<label class="bh-field"><span class="bh-label bh-label-required">Grund, trotzdem freizugeben</span><textarea class="bh-input" name="missing_reason" rows="2" maxlength="2000"></textarea></label><p class="pr-hint is-blocking" data-reason-error hidden>Bitte den Grund angeben.</p>` : '';
    const choice = s.total_cents < 0 ? `<div data-credit></div>` : '';
    const list = `<dl class="pr-check-list">${row('Empfänger und Anschrift', esc(v.recipient.join(', ')))}${row('Betrag', esc(PropUI.outcome(s.total_cents) || 'Keine Abrechnung'))}
      ${row('Zahlungsziel', s.total_cents > 0 ? esc(date(v.due_on)) : '')}${row('Anlagen', `${attached}<div class="pr-muted">${esc(`Zusammen ${PropLetterView.pageCount(v.pages)}`)}</div>${s.attachments.length ? `<div class="pr-muted">${esc(PropLetterView.FOREIGN)}</div>` : ''}`)}</dl>`;
    const what = `${p.released ? `Der Brief zu ${s.statement}` : `Abrechnung ${s.statement} und Brief`} ${p.released ? 'wird' : 'werden'} fest gespeichert. Es wird nichts versendet.`;
    return `${problems(v)}${missing}${block('Das steht im Brief', list)}${block('Was passiert mit dem Guthaben?', choice)}${confirmed(p, s.total_cents < 0 ? credit : '')}
      ${block('Hinweise, bitte ansehen', `${notes(p)}${v.hints.map((h) => PropUI.hint(h)).join('')}`)}<p class="pr-muted">${esc(what)}</p>`;
  }

  /** A released letter: nothing left to do here. */
  const done = (s) => `<p data-letter-state>${esc(PropLetter.state(s))}</p><p class="pr-muted">Ändern geht über „Weitere Aktionen“: neue Brieffassung oder Korrektur.</p>`;

  /**
   * The statement (unless it is released already) and the letter in one go, with what the server asks to be confirmed.
   * reload(): the statement is read anew. → '' or what stayed open after the statement was released
   */
  async function release({ p, s, v, credit, reason, reload }) {
    const open = !p.released;
    if (open) {
      const body = { version: p.statement.version, confirm_scheduled_prepayments: !!p.scheduled, confirm_co2_checked: !!p.needs_co2_check };
      if (p.missing_costs?.length) Object.assign(body, { confirm_missing_costs: true, missing_costs_reason: reason });
      try { await PropApi.release(p.statement.number, body); } catch (e) { await reload(); throw e; }
    }
    try {
      // the statement is fixed now: the letter only follows if it is still exactly what was seen
      const q = s.total_cents < 0 ? `?credit_mode=${credit}` : '';
      const fresh = await PropLetter.call('GET', `/api/statements/${enc(s.statement)}/letter-check${q}`);
      if (fresh.check !== v.check) throw new Error('Der Brief hat sich seit der Vorschau geändert. Bitte die Vorschau ansehen und erneut freigeben.');
      await PropLetter.call('POST', `/api/statements/${enc(s.statement)}/letter`, { previous: s.letter?.number || null, check: v.check, ...(s.total_cents < 0 ? { credit_mode: credit } : {}) });
    } catch (e) {
      if (!open) { await reload(); throw e; }
      return `Die Abrechnung ist freigegeben, der Brief noch nicht: ${e.message}`;
    }
    Toast.show(open ? 'Abrechnung und Brief freigegeben' : 'Brief freigegeben', 'success');
    return '';
  }

  /** Is there a shipment of the earlier letter that is still unsent? → its number, else '' */
  async function waiting(number) {
    if (!number) return '';
    const ship = await PropSend.load(number).catch(() => null);
    return !ship || (['open', 'failed', 'held'].includes(ship.kind) && !ship.lines.some((l) => l.tone === 'ok')) ? number : '';
  }

  return { view, done, problems, release, waiting };
})();
