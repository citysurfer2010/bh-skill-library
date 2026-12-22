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

  function release(s, v, credit, done) {
    if (v.problems.length) throw new Error(v.problems.join(' '));
    const seen = `<p class="pr-muted">${esc(`Anschrift im Fenster: ${v.recipient.join(', ')}`)}</p>${v.hints.map((h) => PropUI.hint(h)).join('')}`;
    const confirm = s.attachments.length ? '<label class="pr-check"><input type="checkbox" name="pages"> Seiten auf Daten anderer Eigentümer geprüft</label>' : '';
    BHModal.open({ title: 'Brief freigeben', submitLabel: 'Freigeben',
      body: `<p>${esc(`Das PDF zu ${s.statement} (${v.pages} Seiten${s.total_cents ? `, ${PropUI.outcome(s.total_cents)}` : ''}) wird jetzt erzeugt und fest gespeichert. Es wird nichts versendet.`)}</p>${seen}${confirm}`,
      onSubmit: async (form) => {
        if (s.attachments.length && !form.elements.pages.checked) throw new Error('Bitte bestätigen, dass die Seiten geprüft sind');
        await call('POST', `/api/statements/${enc(s.statement)}/letter`, { previous: s.letter?.number || null, check: v.check, confirm_pages_checked: !!s.attachments.length, ...(s.total_cents < 0 ? { credit_mode: credit } : {}) });
        Toast.show('Brief freigegeben', 'success'); await done();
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

  return { template, release, year };
})();
