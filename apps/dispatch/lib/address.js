'use strict';
/** "Anschrift prüfen" on one shipment: a test run at LetterXpress; answers like /send also when it takes longer. */
const { fail } = require('./errors');
const postage = require('./postage');
const rules = require('./rules');
const runs = require('./runs');
const shipments = require('./shipments');
const views = require('./views');

async function check(ref, user) {
  const all = shipments.load(ref);
  if (!all.attachments[0] || !all.recipients.some(rules.hasAddress)) throw fail('Zum Prüfen braucht es ein PDF und eine Anschrift', 409);
  const run = runs.open({ phase: 'checking', kind: 'check' });
  const work = postage.checkAddress(user.email, all.attachments[0], all.recipients, all.s).then((result) => {
    shipments.update('shipments', all.s.id, { check_json: JSON.stringify(result) });
    run.set({ phase: 'done', kind: 'check' });
  }, (e) => {
    const error = fail(`Die Anschrift ließ sich nicht prüfen: ${e.message}`.slice(0, 300), 502);
    run.set({ ...runs.failure(error), kind: 'check' });
    throw error;
  });
  work.catch(() => {});
  return (await runs.slow(work)) ? { checking: true, run: run.id } : views.detail(all.s.number);
}

module.exports = { check };
