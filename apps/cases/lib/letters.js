'use strict';
/** "Schreiben": a shipment in BH Versand with recipient, subject and case. BH Versand is the one way out; nothing is sent here. */
const { fail } = require('./errors');
const { load } = require('./access');
const types = require('./types');
const links = require('./links');
const events = require('./events');
const apps = require('./apps');
const { subjectFor } = require('./subject');

/** A private case never puts its title into a suggestion. */
function subject(ref, input, actor) {
  const c = load(ref, actor);
  const type = types.get(c.type);
  const text = String(input.text || '').trim() || type.extra.subject || (c.private ? type.label : c.title);
  return { subject: subjectFor(text, c.number) };
}

async function create(ref, input, actor) {
  const c = load(ref, actor);
  const r = input.recipient || {};
  const contact = String(r.contact || '').trim();
  const name = String(r.name || '').trim();
  if (!contact && !name) throw fail('Empfänger fehlt (Kontakt oder Name)');
  const line = subject(c.number, { text: input.subject }, actor).subject;
  const unit = links.list(c, actor).find((l) => l.kind === 'unit');
  const made = await apps.call('dispatch', 'POST', '/shipments', actor, {
    title: line, subject: line, kind: types.get(c.type).extra.letter_kind || 'Brief', case_ref: c.number, ...(unit ? { unit_key: unit.ref } : {}),
    recipients: [{ ...(contact ? { contact } : {}), ...(name ? { name } : {}), ...(r.email ? { email: r.email } : {}) }],
  });
  events.add(c.id, actor, { kind: 'letter', text: `Sendung ${made.number} in BH Versand angelegt: ${line}` });
  return { number: made.number, url: `/dispatch/s/${made.number}`, subject: line };
}

module.exports = { subject, create };
