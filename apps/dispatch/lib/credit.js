'use strict';
/** The postage credit against every letter still planned. Unknown stays unknown: no remembered amount is ever shown as current. */
const views = require('./views');
const { preview } = require('./preview');

async function overview(user) {
  const numbers = views.list({ view: 'all' }).items.filter((s) => s.status !== 'Verworfen' && s.post_on && !s.sent_ways.post).map((s) => s.number);
  const quote = await preview(user, { numbers });
  const letters = quote.items.filter((q) => q.letter && q.documents.length);
  const need = letters.some((q) => q.postage_cents === null) ? null : letters.reduce((n, q) => n + q.postage_cents, 0);
  const balance = quote.balance_cents;
  return { balance_cents: balance, at: balance === null ? null : new Date().toISOString(), letters: letters.length, need_cents: need,
    missing_cents: balance === null || need === null ? null : Math.max(0, need - balance) };
}

module.exports = { overview };
