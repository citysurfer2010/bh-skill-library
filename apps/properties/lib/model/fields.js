'use strict';
/** Short notation for field definitions. o: { required, ref, master, scope, values, min, signed, check, auto } */
const field = (type) => (label, o = {}) => ({ type, label, ...o });
const f = Object.fromEntries(['text', 'int', 'real', 'cents', 'date', 'bool', 'enum', 'ref', 'master', 'contact', 'iban', 'doc', 'bic'].map((t) => [t, field(t)]));
const validity = (fromRequired) => ({ valid_from: f.date('Gültig ab', { required: fromRequired }), valid_to: f.date('Gültig bis') });
const target = (names) => Object.fromEntries(names.map((n) => [n, f.ref({ property: 'Liegenschaft', building: 'Gebäude', unit: 'Einheit', agreement: 'Mietverhältnis' }[n], { ref: n })]));

/** Longest text a field takes; the history keeps it whole. */
const TEXT_MAX = 2000;

const INTERVALS = { monthly: 'monatlich', quarterly: 'vierteljährlich', half_year: 'halbjährlich', yearly: 'jährlich' };

/** How a charge, a tax notice or a contract is paid, from which account and to which. */
const payment = () => ({
  payment_method: f.enum('Zahlungsart', { values: { direct_debit: 'Lastschrift', transfer: 'Überweisung', standing_order: 'Dauerauftrag' } }),
  pay_account: f.ref('Zahlkonto', { ref: 'bank_account' }),
  payee_account: f.ref('Empfängerkonto', { ref: 'bank_account' }),
});

module.exports = { f, validity, target, payment, INTERVALS, TEXT_MAX };
