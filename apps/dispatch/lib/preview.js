'use strict';
/** What a run would do, for the bar at the bottom and the confirmation: ways, postage, balance. Sends nothing. */
const { fail } = require('./errors');
const rules = require('./rules');
const postage = require('./postage');
const shipments = require('./shipments');
const markup = require('./mail-markup');

const CHANNELS = ['email', 'post'];
const OPEN = new Set(['geplant', 'fehlgeschlagen', undefined]);

/** The deliveries still to make: wanted, and nothing of it is out, running or unclear. */
function plan(all, channels = CHANNELS) {
  const now = rules.latest(all.deliveries);
  return rules.wanted(all.s, all.recipients).filter((w) => channels.includes(w.channel) && OPEN.has(now.get(rules.keyOf(w.channel, w.recipient.id))?.state));
}

async function preview(user, input) {
  const numbers = (Array.isArray(input?.numbers) ? input.numbers : []).slice(0, 100);
  let balance = null; let balanceError = '';
  try { balance = await postage.balance(user.email); } catch (e) { balanceError = e.message.slice(0, 200); }
  const items = [];
  for (const number of numbers) {
    let all; try { all = shipments.load(number); } catch { throw fail(`Sendung ${number} nicht gefunden`, 404); }
    const { s, recipients, attachments } = all;
    const pending = plan(all);
    const letter = pending.find((p) => p.channel === 'post'); let cost = 0; let extra = null; // extra: what proof of delivery adds, chosen or not
    if (letter && attachments.length) {
      const how = { pages: attachments[0].pages, color: !!s.color, duplex: !!s.duplex, international: !rules.isGermany(letter.recipient.country) };
      try { cost = await postage.price(user.email, { ...how, registered: s.registered }); } catch { cost = null; }
      const proof = s.registered === 'none' ? 'einwurf' : s.registered;
      if (cost !== null && !how.international) try { extra = (await postage.price(user.email, { ...how, registered: proof })) - (await postage.price(user.email, { ...how, registered: 'none' })); } catch { extra = null; }
    }
    items.push({
      number: s.number, version: s.version, title: s.title, subject: rules.caseSubject(s.subject, s.case_ref), body: s.body, body_html: s.body_format === 'markup' ? markup.toHtml(s.body) : null, amount_cents: s.amount_cents, reviewed: !!s.reviewed_at, registered: s.registered, color: !!s.color, duplex: !!s.duplex, documents: attachments.map((a) => a.name), files: attachments.map((a) => ({ id: a.id, name: a.name, pages: a.pages })),
      emails: pending.filter((p) => p.channel === 'email').map((p) => ({ name: p.recipient.name, email: p.recipient.email })),
      letter: letter ? { name: letter.recipient.name, address: `${letter.recipient.street}, ${letter.recipient.zip} ${letter.recipient.city}` } : null,
      postage_cents: cost, registered_cents: extra, problems: rules.blockers(s, recipients, attachments),
    });
  }
  return { items, balance_cents: balance, balance_error: balanceError };
}

module.exports = { plan, preview };
