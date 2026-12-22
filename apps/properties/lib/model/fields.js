'use strict';
/** Short notation for field definitions. o: { required, ref, master, scope, values, min, signed } */
const field = (type) => (label, o = {}) => ({ type, label, ...o });
const f = Object.fromEntries(['text', 'int', 'real', 'cents', 'date', 'bool', 'enum', 'ref', 'master', 'contact', 'iban', 'doc'].map((t) => [t, field(t)]));
const validity = (fromRequired) => ({ valid_from: f.date('Gültig ab', { required: fromRequired }), valid_to: f.date('Gültig bis') });
const target = (names) => Object.fromEntries(names.map((n) => [n, f.ref({ property: 'Liegenschaft', building: 'Gebäude', unit: 'Einheit', agreement: 'Mietverhältnis' }[n], { ref: n })]));

/** Longest text a field takes; the history keeps it whole. */
const TEXT_MAX = 2000;

module.exports = { f, validity, target, TEXT_MAX };
