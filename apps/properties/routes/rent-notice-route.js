'use strict';
/**
 * For BH Versand only (apps, no tool, not for the page): the text and recipients of one stage. Answered only while the switch is on,
 * between 9 and 18 o'clock, and while a run of this app holds the claim on the stage: no caller can choose text or recipients, and
 * nobody can start a mail from outside.
 */
const clock = require('../lib/clock');
const settings = require('../lib/rent-settings');
const steps = require('../lib/rent-steps');
const notices = require('../lib/rent-notices');
const { factsOf } = require('../lib/rent-facts');
const { inWindow, isDue } = require('../lib/rent-run');
const { fail } = require('../lib/errors');

async function notice(req) {
  const s = settings.get();
  if (!s.enabled || !s.enabled_by) throw fail('Die Staffel-Erinnerung ist ausgeschaltet', 409);
  if (!inWindow()) throw fail('Versand nur zwischen 9 und 18 Uhr', 409);
  const { day } = clock.berlin();
  const group = steps.find(req.query.key);
  if (!group || !isDue(group, day, s.lead_days) || group.block || notices.changedSince(group)) throw fail('Für diese Stufe geht keine E-Mail raus', 409);
  if (!notices.claimed(group)) throw fail('Diese Stufe ist gerade nicht zum Versand vorgemerkt', 409);
  const facts = await factsOf(group, day, { email: s.enabled_by });
  if (facts.code) throw fail(facts.problem, 409);
  return { ...facts.notice, sender: s.enabled_by };
}

function mountNotice(router) {
  router.get('/rent-steps/notice', async (req, res, next) => {
    try { res.json(await notice(req)); } catch (e) { if (!e.status) next(e); else res.status(e.status).json({ error: e.message }); }
  });
  return router;
}

module.exports = { mountNotice };
