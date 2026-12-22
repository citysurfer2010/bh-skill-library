'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('mails', 'GET', '/cases/:ref/mails', 'Mails of the person with the case number in the subject. A hint only, never a reason to change status or payment.', { number }, ['number']);
