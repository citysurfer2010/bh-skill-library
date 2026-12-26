'use strict';
const { tool } = require('../../lib/api');
const { str, int, bool, list } = require('../schema');

module.exports = tool('ledger_book', 'POST', '/ledger/:ref/bookings',
  'Book on a tenant account. Only what was asked; dry_run tells the balance only.',
  { number: str('RA-….'), type: str('utility_back|utility_credit|small_repair|tenant_repair|damage|electricity|cleaning|keys|dunning_fee|return_debit_fee|other_claim|refund|goodwill|waiver|other_credit|deposit_offset|reduction|installments|opening_offset (as proposed)'), date: { type: 'string' }, due_on: { type: 'string' }, amount_cents: int('Positive cents.'), text: { type: 'string' }, reason: str('Why.'), document_ref: str('D….'), case_ref: str('V….'), year: int('utility_*.'), from: { type: 'string' }, to: { type: 'string' }, monthly_cents: int('reduction.'), percent: { type: 'number' }, disputed: { type: 'boolean' }, item: str('MP-….'), movement: str('deposit_offset: KB-….'), override_reason: str('small_repair, overlap.'), parts: list('{due_on, amount_cents}.'), items: { type: 'array' }, installment_cents: { type: 'integer' }, first_due_on: { type: 'string' }, external_key: { type: 'string' }, dry_run: { type: 'boolean' } }, ['number', 'type']);
