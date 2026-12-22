'use strict';
const { tool } = require('../../lib/api');
const { str } = require('../schema');

module.exports = tool('contactInfo', 'GET', '/contacts/:contact', 'Phone and e-mail of a contact and in how many cases it appears.', { contact: str('C000001') }, ['contact']);
