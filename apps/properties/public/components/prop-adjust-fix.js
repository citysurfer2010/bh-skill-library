'use strict';
/** The way back: the day of dispatch and of receipt, changed by the pencil or taken back. The server keeps every step in the history. */
window.PropAdjustFix = (() => {
  function sentFix(x, context) {
    const D = PropAdjustDialogs;
    return D.ask({ title: 'Verschickt am ändern', fields: D.dayField('Übergeben oder verschickt am', x.sent_on), submitLabel: 'Speichern',
      effect: (form) => `Als Versandtag gilt dann der ${PropUI.date(D.dayOf(form, 'Verschickt am'))}.`,
      send: (form) => PropAdjustApi.act(x.number, 'correct-sent', { version: x.version, sent_on: D.dayOf(form, 'Verschickt am') }) }, context);
  }

  function receiptFix(x, context) {
    const D = PropAdjustDialogs;
    return D.ask({ title: 'Zugegangen am ändern', fields: D.dayField('Beim Mieter angekommen am', x.received_on), submitLabel: 'Speichern',
      effect: (form) => D.received(x, D.dayOf(form, 'Zugegangen am')),
      send: (form) => PropAdjustApi.act(x.number, 'correct-receipt', { version: x.version, received_on: D.dayOf(form, 'Zugegangen am') }) }, context);
  }

  const sentBack = (x, context) => PropAdjustDialogs.plain(x, context, { title: 'Versand zurücknehmen', submitLabel: 'Zurücknehmen', what: 'correct-sent', body: { sent_on: null }, done: 'Zurückgenommen',
    lead: `Die Anpassung steht danach wieder auf „Freigegeben, nicht verschickt“. Ein selbst verschickter Brief wird damit nicht zurückgeholt.` });

  const receiptBack = (x, context) => PropAdjustDialogs.plain(x, context, { title: 'Zugang zurücknehmen', submitLabel: 'Zurücknehmen', what: 'correct-receipt', body: { received_on: null }, done: 'Zurückgenommen',
    lead: `Die Anpassung steht danach wieder auf „Verschickt“, Fristen entfallen.${x.term ? ' Die angelegte neue Miete wird entfernt. Ist schon ein Soll gebucht, geht es nicht.' : ''}` });

  return { DIALOGS: { 'sent-fix': sentFix, 'receipt-fix': receiptFix, 'sent-back': sentBack, 'receipt-back': receiptBack } };
})();
