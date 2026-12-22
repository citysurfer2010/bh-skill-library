'use strict';
/** After the release: how and when the statement reached the tenant (the handover to BH Versand belongs to the letter, prop-letter.js). */
window.PropDelivery = (() => {
  const { date, badge, facts } = PropUI;
  const fail = (e) => Toast.show(e.message, 'error');

  /** p: the preview of a released statement that counts */
  function section(p) {
    const s = p.statement;
    return `<section class="pr-part" data-delivery><h4>Versand und Zugang</h4>${s.done ? `<div>${badge('Erledigt', 'ok')}</div>` : '<p class="pr-muted">Erledigt ist die Abrechnung erst mit dem Zugang beim Mieter.</p>'}
      ${facts([['Versendet am', date(s.sent_on)], ['Versandweg', s.labels.sent_via], ['Zugegangen am', date(s.received_on)], ['Einwendungen bis', date(s.objection_until)], ['Beleg (DMS)', s.delivery_document_ref], ['Sendung in BH Versand', s.dispatch_ref]])}
      <div class="pr-actions"><button type="button" class="bh-btn bh-btn-primary" data-act="delivery">Versand und Zugang eintragen</button></div></section>`;
  }

  async function enter(p, done) {
    const schema = await PropForm.load();
    const fields = schema.objects.utility_statement.fields;
    const names = [['sent_on', 'sent_on'], ['sent_via', 'sent_via'], ['received_on', 'received_on'], ['document_ref', 'delivery_document_ref']];
    const picked = { sent_via: p.statement.sent_via || '', document_ref: p.statement.delivery_document_ref || '' };
    BHModal.open({ title: 'Versand und Zugang', submitLabel: 'Speichern',
      body: names.map(([n, column]) => PropFields.html(n, fields[column], p.statement[column])).join(''),
      onOpen: (dialog) => names.forEach(([n, column]) => PropFields.mount(dialog, n, fields[column], schema, picked)),
      onSubmit: async (form) => {
        const body = { version: p.statement.version };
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
