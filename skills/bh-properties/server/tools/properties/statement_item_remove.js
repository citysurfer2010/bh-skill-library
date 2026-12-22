'use strict';
const { tool } = require('../../lib/api');
const { number, int, str } = require('../schema');

module.exports = tool('statement_item_remove', 'DELETE', '/statements/:ref/items/:item',
  'Remove a cost line that was added with statement_item_add (archived). Other lines are only hidden with statement_item.',
  { number, item: str('Cost item, e.g. CI-0001.'), version: int('Version of the statement.'), item_version: int('Version of the cost item.') }, ['number', 'item', 'version', 'item_version']);
