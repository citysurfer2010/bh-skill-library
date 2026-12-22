'use strict';
/** The deposit of a tenancy: what is agreed, what moved (never changed, only reversed) and what is held back. */
const { f } = require('./fields');
const { euro, date } = require('../format');

const KINDS = { cash: 'Barkaution', savings_book: 'Sparbuch', guarantee: 'Bürgschaft', pledge: 'Verpfändung' };
const MOVEMENTS = { payment: 'Einzahlung Mieter', transfer: 'Umbuchung', interest: 'Zinsen', offset: 'Verrechnung', refund: 'Rückzahlung', guarantee_in: 'Bürgschaft erhalten', guarantee_out: 'Bürgschaft zurückgegeben', guarantee_call: 'Bürgschaft in Anspruch genommen' };
const REASONS = { arrears: 'Mietrückstand', utilities: 'Nebenkosten', damage: 'Schaden/Reparatur', other: 'Sonstiges' };

/** Highest amount of the deposit objects (10 million euros), in whole cents also in the database. */
const MAX_CENTS = 1000000000;
const money = (name, more = '') => ({ max: MAX_CENTS, check: `typeof("${name}") = 'integer' AND "${name}" <= ${MAX_CENTS}${more}` });
/** An amount the app fills in when a settlement is made. */
const fixed = (label) => f.cents(label, { server: true });

module.exports = {
  deposit: { prefix: 'KT', label: 'Kaution', title: (r) => `${KINDS[r.kind]} ${euro(r.target_cents)}`, partOf: 'agreement', fields: {
    agreement: f.ref('Mietverhältnis', { ref: 'agreement', required: true }), kind: f.enum('Art', { values: KINDS, required: true }),
    target_cents: f.cents('Soll', { required: true, ...money('target_cents') }), due_on: f.date('Fällig am'), installments: f.int('Raten (1 bis 3)', { min: 1, max: 3, check: '"installments" BETWEEN 1 AND 3' }),
    bank_account: f.ref('Konto, auf dem sie liegen soll', { ref: 'bank_account' }),
    guarantor_ref: f.contact('Bürge', { check: '"guarantor_ref" IS NULL OR "kind" = \'guarantee\'' }), guarantor_label: f.text('Bürge laut Kontakte'),
    document_ref: f.doc('Dokument (DMS)'), note: f.text('Notiz'),
  } },
  deposit_claim: { prefix: 'KE', label: 'Einbehalt', title: (r) => `${REASONS[r.reason]} ${euro(r.amount_cents)}`, partOf: 'deposit', fields: {
    deposit: f.ref('Kaution', { ref: 'deposit', required: true }), reason: f.enum('Grund', { values: REASONS, required: true }),
    year: f.int('Jahr (bei Nebenkosten)', { min: 1900, max: 2199, check: '"reason" <> \'utilities\' OR "year" IS NOT NULL' }),
    amount_cents: f.cents('Betrag', { required: true, min: 1, ...money('amount_cents', ' AND "amount_cents" > 0') }), basis: f.text('Begründung', { required: true }), document_ref: f.doc('Beleg (DMS)'),
    status: f.enum('Status', { values: { reserved: 'Vorbehalten', determined: 'Festgestellt', released: 'Freigegeben' }, required: false, fallback: 'reserved' }),
  } },
  deposit_movement: { prefix: 'KB', label: 'Kautionsbewegung', title: (r) => `${MOVEMENTS[r.kind]} ${euro(r.amount_cents)}`, immutable: true, counter: 'reverses', unique: [['reverses']], fields: {
    deposit: f.ref('Kaution', { ref: 'deposit', required: true }), kind: f.enum('Art', { values: MOVEMENTS, required: true }),
    amount_cents: f.cents('Betrag', { required: true, min: 1, ...money('amount_cents', ' AND "amount_cents" > 0') }), booked_on: f.date('Gebucht am', { required: true }),
    from_account: f.ref('Von-Konto', { ref: 'bank_account', check: '"from_account" IS NULL OR "kind" IN (\'transfer\', \'offset\', \'refund\')' }),
    to_account: f.ref('Auf-Konto', { ref: 'bank_account', check: '"to_account" IS NULL OR ("kind" IN (\'payment\', \'interest\', \'transfer\') AND "to_account" IS NOT "from_account")' }),
    claim: f.ref('Einbehalt', { ref: 'deposit_claim', check: '("claim" IS NOT NULL) = ("kind" IN (\'offset\', \'guarantee_call\'))' }),
    payment_ref: f.text('Buchung in Finanzen'), note: f.text('Notiz'), reverses: f.ref('Storniert', { ref: 'deposit_movement' }),
  } },
  deposit_settlement: { prefix: 'KA', label: 'Kautionsabrechnung', title: (r) => `Abrechnung vom ${date(r.settled_on)}`, immutable: true, counter: 'reverses', unique: [['reverses']], fields: {
    deposit: f.ref('Kaution', { ref: 'deposit', required: true }), settled_on: f.date('Abgerechnet am', { required: true }), document_ref: f.doc('Schreiben (DMS)'), note: f.text('Notiz'),
    balance_cents: fixed('Guthaben mit Zinsen'), arrears_cents: fixed('Mietrückstand'), damage_cents: fixed('Schäden'), utility_cents: fixed('Einbehalt Nebenkosten'),
    other_cents: fixed('Sonstiges'), payout_cents: fixed('Auszahlung'), back_claim_cents: fixed('Nachforderung'), reverses: f.ref('Storniert', { ref: 'deposit_settlement' }),
  } },
};
