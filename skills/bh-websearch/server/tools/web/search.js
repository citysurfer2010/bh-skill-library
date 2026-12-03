'use strict';
const { call, ok, err, oneLine } = require('../../lib/tavily.js');

module.exports = { name: 'search', description: 'Searches the internet. For current or general questions that the own mails, calendars and files do not answer. Never put private details into the query. Returns titles, links and excerpts; name the links as sources.', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Short query without private details' }, maxResults: { type: 'integer', description: '1 to 10, default 6' }, news: { type: 'boolean', description: 'Only news' }, days: { type: 'integer', description: 'Only results of the last days' }, site: { type: 'string', description: 'Only this domain' } }, required: ['query'] },
  handler: async ({ query, maxResults, news, days, site }) => {
  const q = oneLine(query, 380);
  if (!q) return err('Suchbegriff fehlt');
  const d = Number(days);
  const start = d > 0 ? new Date(Date.now() - Math.min(d, 3650) * 86_400_000).toISOString().slice(0, 10) : null;
  const data = await call('/search', { query: q, max_results: Math.min(10, Math.max(1, Number(maxResults) || 6)), search_depth: 'basic', ...(news ? { topic: 'news' } : {}), ...(start ? { start_date: start } : {}), ...(site ? { include_domains: [String(site)] } : {}) });
  const hits = data.results || [];
  if (!hits.length) return ok('Nichts gefunden.');
  return ok(hits.map((r, i) => `${i + 1}. ${oneLine(r.title, 160)}\n${r.url}${r.published_date ? `\nStand: ${oneLine(r.published_date, 40)}` : ''}\n${oneLine(r.content, 700)}`).join('\n\n'));},
};
