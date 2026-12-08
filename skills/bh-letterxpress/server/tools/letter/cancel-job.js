'use strict';
const { call, ok } = require('../../lib/lxp.js');

module.exports = { name: 'cancel_job', description: 'Cancels a letter sent by post. Possible only within 15 minutes after sending and before it is printed.', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } },
  handler: async ({ id }) => { const n = Math.trunc(Number(id)); if (!(n > 0)) throw new Error('id fehlt'); await call('DELETE', `printjobs/${n}`); return ok(`Brief ${n} storniert.`); } };
