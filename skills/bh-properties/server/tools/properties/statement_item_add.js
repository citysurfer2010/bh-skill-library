'use strict';
const { tool } = require('../../lib/api');
const { number, int, str } = require('../schema');

module.exports = tool('statement_item_add', 'POST', '/statements/:ref/items',
  'Add a cost line to the flat and period of a draft statement (NK-…). Recomputes the draft.',
  { number, version: int('Version of the statement.'), cost_type: str('Key, e.g. water, caretaker, other_operating.'), title: str('Wording in the letter, no colon.'), amount_cents: int('Amount.'), total_cents: int('Total of the estate.'),
    allocation_key: str('area | mea | units | consumption | fixed | direct.'), key_share: { type: 'number', description: 'Share by the key.' }, key_total: { type: 'number', description: 'Key total.' }, note: str('Note.') }, ['number', 'version', 'cost_type', 'title', 'amount_cents']);
