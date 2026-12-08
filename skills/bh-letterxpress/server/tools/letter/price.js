'use strict';
const { call, json, specification, registered } = require('../../lib/lxp.js');

module.exports = { name: 'price', description: 'Price of one letter by post (printing, envelope and postage, incl. VAT) before sending.', inputSchema: { type: 'object', required: ['pages'], properties: {
  pages: { type: 'integer', description: 'Pages of the PDF' }, color: { type: 'boolean' }, duplex: { type: 'boolean', description: 'Print on both sides' }, international: { type: 'boolean' },
  registered: { type: 'string', enum: ['none', 'einwurf', 'einschreiben'], description: 'Einschreiben Einwurf or Einschreiben (only within Germany)' } } },
  handler: async (a) => {
    const pages = Math.trunc(Number(a.pages));
    if (!(pages >= 1 && pages <= 200)) throw new Error('pages muss zwischen 1 und 200 liegen');
    const reg = registered(a.registered, a.international);
    const d = await call('GET', 'price', { letter: { specification: { pages, ...specification(a) }, ...(reg ? { registered: reg } : {}) } });
    return json({ price: d.price, currency: 'EUR', pages, registered: reg });
  } };
