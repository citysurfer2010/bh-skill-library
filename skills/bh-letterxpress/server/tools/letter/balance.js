'use strict';
const { call, json } = require('../../lib/lxp.js');

module.exports = { name: 'balance', description: 'Credit left on the LetterXpress account for letters by post, in euro.', inputSchema: { type: 'object', properties: {} },
  handler: async () => { const d = await call('GET', 'balance'); return json({ balance: d.balance, currency: d.currency || 'EUR' }); } };
