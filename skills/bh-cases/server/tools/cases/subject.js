'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('subject', 'GET', '/cases/:ref/subject', 'Subject line with the case number for a mail or letter about this case.', { number, text: str('own wording') }, ['number']);
