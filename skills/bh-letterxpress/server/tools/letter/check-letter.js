'use strict';
/** Test upload: LetterXpress reads the address and counts pages, nothing is printed; the test job is removed again. */
const { call, json, checksum, specification, pdfBase64, job } = require('../../lib/lxp.js');

module.exports = { name: 'check_letter', description: 'Checks a letter PDF before sending, without sending it: the address LetterXpress reads in the window field, the pages and the price.', inputSchema: { type: 'object', required: ['pdfBase64'], properties: {
  pdfBase64: { type: 'string', description: 'The letter as PDF, base64' }, color: { type: 'boolean' }, duplex: { type: 'boolean' }, international: { type: 'boolean' } } },
  handler: async (a) => {
    const b64 = pdfBase64(a.pdfBase64);
    const d = await call('POST', 'printjobs', { letter: { base64_file: b64, base64_file_checksum: checksum(b64), specification: specification(a), notice: 'Prüfung durch Zottel, wird nicht gesendet' } }, 'test');
    const seen = job(d);
    if (seen.id) await call('DELETE', `printjobs/${encodeURIComponent(seen.id)}`, {}, 'test').catch(() => {});
    const letter = seen.letters[0] || {};
    return json({ address: letter.address || null, pages: letter.pages || null, price: letter.price ?? null });
  } };
