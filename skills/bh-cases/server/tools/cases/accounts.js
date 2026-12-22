'use strict';
const { tool } = require('../../lib/api');

module.exports = tool('accounts', 'GET', '/finance-accounts', 'Bank accounts of BH Finanzen (names).', {});
