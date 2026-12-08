'use strict';
const { call, json, job } = require('../../lib/lxp.js');

module.exports = { name: 'job', description: 'One letter sent by post: status, address, price, tracking of a registered letter.', inputSchema: { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } },
  handler: async ({ id }) => { const n = Math.trunc(Number(id)); if (!(n > 0)) throw new Error('id fehlt'); return json(job(await call('GET', `printjobs/${n}`))); } };
