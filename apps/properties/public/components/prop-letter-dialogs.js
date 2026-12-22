'use strict';
/** The small dialogs of the letter: its release, the handover of all open letters of a year and the fixed wording. */
window.PropLetterDialogs = (() => {
  const { esc } = PropUI;
  const call = (method, path, body) => PropLetter.call(method, path, body);
  const enc = encodeURIComponent;

  function template(done) {
    return call('GET', '/api/letter-template').then((t) => {
      const fields = t.fields.map((f) => `<label class="bh-field"><span class="bh-label">${esc(f.label)}${f.value !== f.standard ? ' (geändert)' : ''}</span>
        <textarea class="bh-input" name="${esc(f.key)}" rows="${f.value.length > 200 ? 8 : 2}">${esc(f.value)}</textarea></label>`).join('');
      const names = Object.keys(t.placeholders).map((k) => `{${k}}`).join(' ');
      const texts = (form) => Object.fromEntries(t.fields.map((f) => [f.key, form.elements[f.key].value]));
      BHModal.open({ title: 'Vorlagentext des Briefs', submitLabel: 'Speichern',
        body: `<p class="pr-muted">${esc(`Platzhalter: ${names}`)}</p><div class="pr-actions"><button type="button" class="bh-btn" data-preview-template>Vorschau (PDF)</button>
          <button type="button" class="bh-btn" data-reset-template>Standard wiederherstellen</button></div>${fields}`,
        onOpen: (d) => {
          d.querySelector('[data-preview-template]').addEventListener('click', async () => {
            const tab = window.open('', '_blank'); // opened on the click, else the browser blocks it
            try { const blob = await call('POST', '/api/letter-template/preview.pdf', { texts: texts(d.querySelector('form')) }); tab.location = URL.createObjectURL(blob); } catch (e) { tab?.close(); Toast.show(e.message, 'error'); }
          });
          d.querySelector('[data-reset-template]').addEventListener('click', () => {
            const form = d.querySelector('form');
            for (const f of t.fields) form.elements[f.key].value = f.standard;
            Toast.show('Standardtexte eingesetzt, noch speichern', 'success');
          });
        },
        onSubmit: async (form) => { await call('POST', '/api/letter-template', { texts: texts(form) }); Toast.show('Vorlage gespeichert', 'success'); await done(); } });
    });
  }

  const CREDIT = { payout: 'Das Guthaben wird ausgezahlt.', offset: 'Das Guthaben wird mit dem Mietrückstand verrechnet.' };
  /**
   * "Freigeben": the statement (unless it is released already) and the letter in one go, with what the server asks to be
   * confirmed. Only a missing cost asks for input. p: the computation; s: the letter status; v: the preview the person saw.
   * done(notice): draw anew; notice says what stayed open.
   */
  function approve(p, s, v, credit, done) {
    if (v.problems.length) throw new Error(v.problems.join(' '));
    const open = !p.released;
    const info = (text) => PropUI.hint(text, 'info');
    const missing = open && p.missing_costs?.length ? `${p.missing_costs.map((t) => PropUI.hint(t, 'blocking')).join('')}<label class="bh-field" data-field="missing_reason"><span class="bh-label bh-label-required">Grund, trotzdem freizugeben</span><textarea class="bh-input" name="missing_reason" rows="2" maxlength="2000"></textarea></label>` : '';
    // the person has seen these beside the calculation already: folded, not one below the other
    const seen = open ? [...p.notices.filter((n) => n.severity !== 'blocking').map((n) => PropUI.hint(n.text, n.severity)),
      p.scheduled ? info('Die Vorauszahlungen werden nach Soll abgerechnet.') : '', p.needs_co2_check ? info('Mit „Freigeben“ gilt der CO2-Anteil des Vermieters als geprüft.') : ''].filter(Boolean) : [];
    const notes = seen.length > 2 ? `<details class="pr-hintfold"><summary>${seen.length} Hinweise, gelten mit „Freigeben“ als gesehen</summary>${seen.join('')}</details>` : seen.join('');
    const what = `${open ? `Abrechnung ${s.statement} und Brief` : `Der Brief zu ${s.statement}`} (${v.pages} Seiten${s.total_cents ? `, ${PropUI.outcome(s.total_cents)}` : ''}) ${open ? 'werden' : 'wird'} fest gespeichert. Es wird nichts versendet.`;
    BHModal.open({ title: open || !s.letter ? 'Freigeben' : 'Neue Brieffassung freigeben', submitLabel: 'Freigeben', busyLabel: 'Gibt frei …',
      body: `${missing}<p>${esc(what)}</p><p class="pr-muted">${esc(`Anschrift im Fenster: ${v.recipient.join(', ')}`)}</p>${s.total_cents < 0 ? info(CREDIT[credit]) : ''}${notes}${v.hints.map((h) => PropUI.hint(h)).join('')}${s.attachments.length ? info(PropLetterView.FOREIGN) : ''}`,
      onSubmit: async (form) => {
        if (open) {
          const body = { version: p.statement.version, confirm_scheduled_prepayments: !!p.scheduled, confirm_co2_checked: !!p.needs_co2_check };
          if (missing) {
            const reason = form.elements.missing_reason.value.trim();
            if (!reason) throw Object.assign(new Error('Bitte den Grund angeben.'), { field: 'missing_reason' });
            Object.assign(body, { confirm_missing_costs: true, missing_costs_reason: reason });
          }
          try { await PropApi.release(p.statement.number, body); } catch (e) { await done(); throw e; }
        }
        try {
          // the statement is fixed now: the letter only follows if it is still exactly what was seen
          const q = s.total_cents < 0 ? `?credit_mode=${credit}` : '';
          const fresh = await call('GET', `/api/statements/${enc(s.statement)}/letter-check${q}`);
          if (fresh.check !== v.check) throw new Error('Der Brief hat sich seit der Vorschau geändert. Bitte die Vorschau ansehen und erneut freigeben.');
          await call('POST', `/api/statements/${enc(s.statement)}/letter`, { previous: s.letter?.number || null, check: v.check, ...(s.total_cents < 0 ? { credit_mode: credit } : {}) });
        } catch (e) {
          if (!open) { await done(); throw e; }
          await done(`Die Abrechnung ist freigegeben, der Brief noch nicht: ${e.message}`);
          return;
        }
        Toast.show(open ? 'Abrechnung und Brief freigegeben' : 'Brief freigegeben', 'success'); await done();
      } });
  }

  function year(s, done) {
    BHModal.open({ title: `Offene Briefe ${s.year} übergeben`, submitLabel: 'Übergeben', busyLabel: 'Übergibt …',
      body: '<p>Jeder freigegebene, noch nicht übergebene Brief des Jahres wird als Sendung an BH Versand gegeben. Dort wird geprüft und abgesendet.</p>',
      onSubmit: async () => {
        const out = await call('POST', '/api/letters/dispatch', { year: s.year });
        await done();
        const each = [...out.handed_over.map((x) => [x, [`Sendung ${x.shipment}`, ...x.notes].join('. ')]), ...out.open.map((x) => [x, `offen: ${x.reason}`])]
          .map(([x, what]) => `<li>${esc(`${x.tenant} (${x.statement}): ${what}`)}</li>`).join('');
        // only a result: nothing left to cancel
        return { next: { title: `${out.handed_over.length} übergeben, ${out.open.length} offen`, body: each ? `<ul>${each}</ul>` : '<p>Nichts offen.</p>', submitLabel: 'Schließen',
          onOpen: (d) => d.querySelector('[data-cancel]').remove(), onSubmit: async () => {} } };
      } });
  }

  return { template, approve, year };
})();
