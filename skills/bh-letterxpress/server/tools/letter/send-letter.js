'use strict';
/** Sends a real letter by post. Costs money: apps show a card first. Can be cancelled within 15 minutes. */
const { call, json, checksum, specification, registered, pdfBase64, job } = require('../../lib/lxp.js');
const { registeredProblem } = require('../../lib/window.js');

module.exports = { name: 'send_letter', description: 'Sends a letter PDF by post through LetterXpress (printed, enveloped, posted; costs money). The address must stand in the window field of page 1 (DIN 5008). Can be cancelled within 15 minutes.', inputSchema: { type: 'object', required: ['pdfBase64'], properties: {
  pdfBase64: { type: 'string', description: 'The letter as PDF, base64' }, filename: { type: 'string' }, color: { type: 'boolean' }, duplex: { type: 'boolean' }, international: { type: 'boolean' },
  registered: { type: 'string', enum: ['none', 'einwurf', 'einschreiben'] }, dispatchDate: { type: 'string', description: 'YYYY-MM-DD, in the future' }, notice: { type: 'string', description: 'Own note, max 255 characters' } } },
  handler: async (a) => {
    const b64 = pdfBase64(a.pdfBase64);
    const reg = registered(a.registered, a.international);
    if (a.dispatchDate && !/^\d{4}-\d{2}-\d{2}$/.test(a.dispatchDate)) throw new Error('dispatchDate im Format JJJJ-MM-TT');
    const problem = reg ? await registeredProblem(Buffer.from(b64, 'base64')) : '';
    if (problem) throw new Error(`${problem}. Nichts wurde gesendet.`);
    const letter = { base64_file: b64, base64_file_checksum: checksum(b64), specification: specification(a), ...(reg ? { registered: reg } : {}), ...(a.dispatchDate ? { dispatch_date: a.dispatchDate } : {}), ...(a.filename ? { filename_original: String(a.filename).slice(0, 120) } : {}), ...(a.notice ? { notice: String(a.notice).slice(0, 255) } : {}) };
    return json({ sent: true, ...job(await call('POST', 'printjobs', { letter })) });
  } };
