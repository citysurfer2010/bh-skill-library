'use strict';
/** Test upload: LetterXpress reads the address and counts pages, nothing is printed; the test job is removed again. */
const { call, json, checksum, specification, registered, pdfBase64, job } = require('../../lib/lxp.js');
const { registeredProblem } = require('../../lib/window.js');

module.exports = { name: 'check_letter', description: 'Checks a letter PDF before sending, without sending it: the address LetterXpress reads in the window field, the pages and the price. With registered also whether the code of the registered letter would cover text in the window (problem).', inputSchema: { type: 'object', required: ['pdfBase64'], properties: {
  pdfBase64: { type: 'string', description: 'The letter as PDF, base64' }, color: { type: 'boolean' }, duplex: { type: 'boolean' }, international: { type: 'boolean' }, registered: { type: 'string', enum: ['none', 'einwurf', 'einschreiben'] } } },
  handler: async (a) => {
    const b64 = pdfBase64(a.pdfBase64);
    const problem = registered(a.registered, a.international) ? await registeredProblem(Buffer.from(b64, 'base64')) : '';
    const d = await call('POST', 'printjobs', { letter: { base64_file: b64, base64_file_checksum: checksum(b64), specification: specification(a), notice: 'Prüfung durch Zottel, wird nicht gesendet' } }, 'test');
    const seen = job(d);
    if (seen.id) await call('DELETE', `printjobs/${encodeURIComponent(seen.id)}`, {}, 'test').catch(() => {});
    const letter = seen.letters[0] || {};
    return json({ address: letter.address || null, pages: letter.pages || null, price: letter.price ?? null, ...(problem ? { problem } : {}) });
  } };
