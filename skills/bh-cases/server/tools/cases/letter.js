'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('letter', 'POST', '/cases/:ref/letters', 'Create a shipment in BH Versand with recipient, subject and case. Sends nothing; the person sends there.', {
  number, recipient: { type: 'object', description: '{contact: C000001} or {name, email}' }, subject: str('own wording'),
}, ['number', 'recipient']);
