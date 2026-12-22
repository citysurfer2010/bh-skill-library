'use strict';
/** Standing orders: what is set up at the bank for a running obligation. The app changes nothing at the bank. */
const { f, payment, INTERVALS } = require('./fields');
const { euro } = require('../format');

// house money is a contract, so two kinds of obligation are enough
const OBLIGATIONS = () => ({ tax_notice: f.ref('Grundsteuerbescheid', { ref: 'tax_notice' }), contract: f.ref('Vertrag', { ref: 'contract' }) });

module.exports = {
  standing_order: { prefix: 'DA', label: 'Dauerauftrag', title: (r) => `${euro(r.amount_cents)} ${INTERVALS[r.interval] || ''}`, accepts: ['standing_order_item'], fields: {
    // one obligation, further ones as parts; none at all: the order pays for nothing any more
    ...OBLIGATIONS(),
    method: f.enum('Zahlungsart', { values: payment().payment_method.values, required: true }),
    pay_account: f.ref('Auftragskonto', { ref: 'bank_account', required: true }), payee_account: f.ref('Empfängerkonto', { ref: 'bank_account' }),
    amount_cents: f.cents('Betrag', { required: true }), interval: f.enum('Rhythmus', { values: INTERVALS, required: true }), execution_day: f.int('Ausführungstag', { min: 1, max: 31 }),
    first_on: f.date('Erste Ausführung'), last_on: f.date('Letzte Ausführung'), bank_note: f.text('Bank / Hinweis'),
    valid_from: f.date('Gültig ab', { required: true }), valid_to: f.date('Gültig bis'), replaces: f.ref('Ersetzt Fassung', { ref: 'standing_order', loose: true }),
    confirmed_on: f.date('In der Bank geändert am'),
  } },
  standing_order_item: { prefix: 'DI', label: 'Weitere Verpflichtung', title: () => 'Weitere Verpflichtung', partOf: 'standing_order', exactlyOne: ['tax_notice', 'contract'], fields: {
    standing_order: f.ref('Dauerauftrag', { ref: 'standing_order', required: true }), ...OBLIGATIONS(),
  } },
};
