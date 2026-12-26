'use strict';
/** Stored shipments as the page and the tools get them: the short form for lists, the full one for one record. */
const { getDb } = require('./db');
const rules = require('./rules');
const settings = require('./settings');
const people = require('./people');
const postage = require('./postage');
const LOCKED = new Set(['läuft', 'gesendet', 'zugestellt', 'unklar', 'angehalten']);
// The provider's technical words stay in the database; the page says what it means.
const UNCLEAR = 'Die Antwort des Anbieters kam nicht an. Ob es rausging, ist offen.';
const { trackingUrl } = require('./tracking-link');
const markup = require('./mail-markup');
const store = () => require('./shipments'); // required late: shipments.js answers with detail()

/** The short form for lists. */
function brief({ s, recipients, attachments, deliveries }) {
  const ways = rules.defaults(recipients, s.amount_cents, settings.get());
  return {
    number: s.number, title: s.title, kind: s.kind, subject: s.subject, amount_cents: s.amount_cents, due_on: s.due_on, valid_until: s.valid_until, period_from: s.period_from, period_to: s.period_to, tenant: s.tenant, case_ref: s.case_ref, context: s.context,
    status: rules.status(s, recipients, attachments, deliveries), version: s.version, email_on: !!s.email_on, post_on: !!s.post_on, registered: s.registered, color: !!s.color, duplex: !!s.duplex,
    reviewed: s.reviewed_at ? { by: s.reviewed_by, at: s.reviewed_at } : null, locked: rules.isLocked(deliveries), pages: attachments[0]?.pages || 0,
    recipients: recipients.map(({ id, shipment_id, ...r }) => r), reason: s.channels_manual ? 'Von Hand festgelegt' : s.post_on ? ways.reason : '', manual: !!s.channels_manual, blockers: rules.blockers(s, recipients, attachments),
    tracking: deliveries.filter((d) => d.tracking).map((d) => ({ number: d.tracking, url: trackingUrl(d.tracking) })),
    archive_state: s.archive_state, running: deliveries.some((d) => d.state === 'läuft'),
    sent_ways: { email: deliveries.some((d) => d.channel === 'email' && LOCKED.has(d.state)), post: deliveries.some((d) => d.channel === 'post' && LOCKED.has(d.state)) },
  };
}

/** Where a letter made by BH Immobilien is made anew. */
function renewUrl(s) {
  const [, number] = /^properties:(NK-\d+)$/.exec(s.external_key || '') || [];
  return number ? `/properties/statements/${number}?letter=new` : '';
}

function detail(ref) {
  const all = store().load(ref); const { s, attachments, deliveries } = all;
  const main = attachments[0];
  const stored = s.check_json ? JSON.parse(s.check_json) : null;
  const check = stored && main && stored.key === postage.checkKey(main, all.recipients, s.registered) ? { ok: stored.ok, read: stored.read, problem: stored.problem } : null;
  return {
    ...brief(all), body: s.body, body_format: s.body_format, body_html: s.body_format === 'markup' ? markup.toHtml(s.body) : null, unit_key: s.unit_key, check, renew_url: renewUrl(s), letter: s.letter ? JSON.parse(s.letter) : null, archive_error: s.archive_error, proof_ref: s.proof_ref, case_noted: !!s.case_noted, created_by: s.created_by, created_at: s.created_at,
    attachments: attachments.map((a) => ({ id: a.id, name: a.name, size: a.size, pages: a.pages, sha256: a.sha256, document_ref: a.document_ref, main: !!a.main })),
    deliveries: deliveries.map((d) => ({ id: d.id, channel: d.channel, registered: d.registered, state: d.state, to_name: d.to_name, to_address: d.to_address, external_id: d.external_id, tracking: d.tracking, tracking_url: trackingUrl(d.tracking), price_cents: d.price_cents, sent_at: d.sent_at, delivered_at: d.delivered_at, error: d.state === 'unklar' ? UNCLEAR : d.error, actor: d.actor, looked_at: d.looked_at, lookup: d.lookup,
      retry_at: d.state === 'unklar' ? new Date(Date.parse(d.started_at || d.created_at) + rules.RETRY_MS).toISOString() : null,
      cancel_until: d.channel === 'post' && d.state === 'gesendet' ? new Date(Date.parse(d.sent_at) + rules.CANCEL_MS).toISOString() : null })),
    events: store().rows.events(s.id).map((e) => ({ ...e, who: e.actor === 'system' ? 'Automatisch' : people.get(e.actor)?.name || e.actor })),
  };
}

const all = () => getDb().prepare('SELECT id FROM shipments ORDER BY id').all().map((r) => store().load(r.id));

/** view: due | sent | open | all; q searches title, number, subject, recipient and context. */
function list({ view = 'all', q = '' } = {}) {
  const IN = { due: ['Entwurf', 'Zu prüfen'], sent: ['Versendet', 'Zugestellt'], open: ['Teilweise versendet', 'Fehler'] };
  const items = all().map(brief);
  const counts = Object.fromEntries(Object.entries(IN).map(([k, v]) => [k, items.filter((i) => v.includes(i.status)).length]));
  const needle = String(q).trim().toLowerCase();
  const hit = (i) => !needle || [i.number, i.title, i.subject, i.context, ...i.recipients.map((r) => r.name)].some((t) => String(t).toLowerCase().includes(needle));
  return { items: items.filter((i) => (IN[view] ? IN[view].includes(i.status) : true) && hit(i)).sort((a, b) => String(a.due_on || '9999').localeCompare(b.due_on || '9999') || a.number.localeCompare(b.number)), counts: { ...counts, all: items.length } };
}

module.exports = { brief, detail, list };
