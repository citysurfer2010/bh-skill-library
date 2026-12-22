'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('getPayment', 'GET', '/cases/:ref/payment', 'Payment of a case: status, data, warnings, whether a person confirmed it.', { number }, ['number']);
