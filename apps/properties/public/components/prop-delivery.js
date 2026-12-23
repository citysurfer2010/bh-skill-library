'use strict';
/** After the release: how and when the statement reached the tenant (the handover to BH Versand belongs to the letter, prop-letter.js). */
window.PropDelivery = (() => {
  const { date, badge, facts } = PropUI;
  const fail = (e) => Toast.show(e.message, 'error');

  /** p: the preview of a released statement that counts; out: it has left the house */
  function section(p, out) {
    const s = p.statement; const button = (text) => `<div class="pr-actions"><button type="button" class="bh-btn" data-act="delivery">${text}</button></div>`;
    if (!out) {
      return `<details class="pr-more" data-delivery${s.delivery_note ? ' open' : ''}><summary>Brief selbst verschickt oder übergeben?</summary><p class="pr-muted">Dann hier Datum und Weg eintragen. Bei „Jetzt verschicken“ passiert das von selbst.</p>${facts([['Hinweise', s.delivery_note]])}${button('Versand selbst eintragen')}</details>`;
    }
    return `<section class="pr-nk-box" data-delivery><h4>Zugang beim Mieter</h4>${s.done ? `<div>${badge('Erledigt', 'ok')}</div>` : '<p>Trage ein, wann der Brief angekommen ist. Erst damit ist die Abrechnung erledigt, und ab dann läuft die Frist für Einwendungen.</p>'}
      ${facts([['Versendet am', date(s.sent_on)], ['Versandweg', s.labels.sent_via], ['Zugegangen am', date(s.received_on)], ['Einwendungen bis', date(s.objection_until)], ['Nachweis', s.delivery_document_ref], ['Hinweise', s.delivery_note]])}
      ${button(s.received_on ? 'Angaben ändern' : 'Zugang eintragen')}</section>`;
  }

  async function enter(p, done) {
    const schema = await PropForm.load();
    const s = p.statement; const known = schema.objects.utility_statement.fields; const out = !!s.sent_on;
    const names = [['sent_on', 'sent_on'], ['sent_via', 'sent_via'], ['received_on', 'received_on'], ['document_ref', 'delivery_document_ref']];
    const fields = { ...known, delivery_document_ref: { ...known.delivery_document_ref, label: 'Nachweis (freiwillig)' }, received_on: { ...known.received_on, label: 'Angekommen am' } };
    const picked = { sent_via: s.sent_via || '', document_ref: s.delivery_document_ref || '' };
    const field = (i) => PropFields.html(names[i][0], fields[names[i][1]], s[names[i][1]]);
    const help = (text) => `<p class="pr-muted">${text}</p>`;
    BHModal.open({ title: out ? 'Zugang beim Mieter eintragen' : 'Versand selbst eintragen', submitLabel: 'Speichern',
      body: `<p>${out ? 'Wann ist der Brief beim Mieter angekommen? Der Versand ist schon eingetragen.' : 'Nur ausfüllen, wenn du den Brief selbst verschickt oder übergeben hast. Hier wird nichts gesendet.'}</p>
        <section><h3>${out ? 'Versand' : '1. Wann und wie verschickt?'}</h3><div class="pr-delivery-pair">${field(0)}${field(1)}</div></section>
        <section><h3>${out ? 'Zugang' : '2. Wann angekommen?'}</h3>${field(2)}${help(`${out ? '' : 'Noch nicht bekannt? Leer lassen und später nachtragen. '}Bei Post der Tag im Briefkasten, bei E-Mail meist der Tag des Versands.`)}</section>
        <section>${field(3)}${help('Dokument aus BH Dokumente, z. B. der Zustellnachweis des Einschreibens.')}</section>
        <label class="bh-field"><span class="bh-label">Hinweise (freiwillig)</span><textarea class="bh-input" name="note" rows="3" maxlength="2000">${PropUI.esc(s.delivery_note || '')}</textarea><span class="pr-muted">Nur für dich, der Mieter sieht das nicht.</span></label>`,
      onOpen: (dialog) => {
        dialog.classList.add('pr-delivery');
        names.forEach(([n, column]) => PropFields.mount(dialog, n, fields[column], schema, picked));
        if (out) dialog.querySelector('[name="received_on"]').setAttribute('autofocus', '');
      },
      onSubmit: async (form) => {
        const body = { version: p.statement.version, note: form.elements.note.value.trim() };
        for (const [n, column] of names) {
          try { body[n] = PropFields.read(form, n, fields[column], picked); } catch (e) { e.field = n; throw e; }
        }
        const out = await PropApi.delivery(p.statement.number, body);
        Toast.show('Gespeichert', 'success');
        out.warnings.forEach((w) => Toast.show(w, 'error'));
        await done();
      } });
  }

  const run = (p, done) => enter(p, done).catch(fail);
  return { section, run };
})();
