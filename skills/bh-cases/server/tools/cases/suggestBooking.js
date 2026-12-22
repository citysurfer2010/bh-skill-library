'use strict';
const { tool } = require('../../lib/api');
const { number, str, oneOf, id, cents, costFields } = require('../schema');

module.exports = tool('suggestBooking', 'GET', '/cases/:ref/costs/:id/bookings', 'Bookings that could have paid a cost row. Only a person assigns one, in the browser.', { number, id }, ['number', 'id']);
