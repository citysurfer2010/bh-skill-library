'use strict';
const { call, publicUrl, ok, err } = require('../../lib/tavily.js');

const PART = 12_000;

module.exports = { name: 'fetch', description: 'Reads the text of one public web page, normally a link from a search.', inputSchema: { type: 'object', properties: { url: { type: 'string' }, offset: { type: 'integer', description: 'Continue a long page at this character' } }, required: ['url'] },
  handler: async ({ url, offset }) => {
  const data = await call('/extract', { urls: [publicUrl(url)], format: 'text' });
  const text = String(data.results?.[0]?.raw_content || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return err('Die Seite ließ sich nicht lesen');
  const from = Math.max(0, Number(offset) || 0);
  return ok(`${text.slice(from, from + PART)}${from + PART < text.length ? `\n[gekürzt, weiter mit offset ${from + PART}]` : ''}`);},
};
