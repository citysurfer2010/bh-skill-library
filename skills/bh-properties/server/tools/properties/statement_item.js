'use strict';
const { tool } = require('../../lib/api');
const { number, int, str, bool } = require('../schema');

module.exports = tool('statement_item', 'POST', '/statements/:ref/items/:item',
  'Change one cost line of a draft statement (NK-…): show or hide it, rename, correct figures. Recomputes the draft.',
  { number, item: str('Cost item, e.g. CI-0001.'), version: int('Version of the statement.'), item_version: int('Version of the cost item.'), allocatable: bool('false hides the line from the statement.'), title: str('Wording in the letter, no colon.'),
    amount_cents: int('Amount.'), total_cents: int('Total of the estate.'), allocation_key: str('area | mea | units | consumption | fixed | direct.'), key_share: { type: 'number', description: 'Share by the key.' }, key_total: { type: 'number', description: 'Key total.' } }, ['number', 'item', 'version', 'item_version']);
