'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('types', 'GET', '/case-types', 'Case types with their extra fields, statuses (and preconditions), required documents; also phases, known people and flats used on cases.', {});
