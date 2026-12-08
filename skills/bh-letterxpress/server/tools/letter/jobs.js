'use strict';
const { call, json, job } = require('../../lib/lxp.js');

const FILTERS = ['queue', 'hold', 'done', 'canceled'];
module.exports = { name: 'jobs', description: 'Letters sent by post: waiting (queue), held (hold), done or canceled, newest first, with address, price and tracking.', inputSchema: { type: 'object', properties: { filter: { type: 'string', enum: FILTERS } } },
  handler: async ({ filter }) => {
    if (filter && !FILTERS.includes(filter)) throw new Error(`filter muss ${FILTERS.join(', ')} sein`);
    const d = await call('GET', `printjobs${filter ? `?filter=${filter}` : ''}`);
    return json((d.printjobs || []).slice(0, 30).map(job));
  } };
