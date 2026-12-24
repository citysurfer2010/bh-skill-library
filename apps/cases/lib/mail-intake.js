'use strict';
/**
 * New mails of a person → their cases (only for people who switched it on). Certain: the number in the subject, the same
 * conversation, or the only open case of this sender when the model picks it too. Everything else is a suggestion a person
 * decides, also that a matter without a case needs one (lib/triage.js, proposals.js). A certain mail writes an internal note and may
 * set next step and an empty due date, never a status or a payment.
 */
const { getDb, nowIso, tx } = require('./db');
const { fail } = require('./errors');
const { load, canSee } = require('./access');
const { berlinDay } = require('./dates');
const apps = require('./apps');
const events = require('./events');
const caseUpdate = require('./case-update');
const gateway = require('./gateway');
const mail = require('./mail');
const read = require('./mail-read');
const triage = require('./triage');
const proposals = require('./proposals');

const QUERY = '-from:me -in:spam -in:trash -category:promotions -category:social newer_than:4d';
const PER_RUN = 15;
const MIN_TEXT = 30; // shorter: a scan sent to oneself or an empty mail, nothing a note could say
const CLOSED = new Set(['done', 'cancelled']);

const isOn = (email) => !!getDb().prepare('SELECT mail_intake FROM people WHERE email = ?').get(email)?.mail_intake;
function setOn(email, on) {
  getDb().prepare('UPDATE people SET mail_intake = ? WHERE email = ?').run(on ? 1 : 0, email);
  return { on: isOn(email) };
}

const known = (email, id) => getDb().prepare('SELECT 1 FROM case_mail_items WHERE email = ? AND message_id = ?').get(email, id);
const openCases = (person) => getDb().prepare("SELECT * FROM cases WHERE phase NOT IN ('done', 'cancelled') AND (private = 0 OR created_by = ?) ORDER BY updated_at DESC, id DESC LIMIT 80").all(person);

/** Number in the subject, or a conversation a person or this run already put to a case. */
function certain(m, actor) {
  const number = /\bV\d{6}\b/.exec(m.subject)?.[0];
  if (number) { const c = getDb().prepare('SELECT * FROM cases WHERE number = ?').get(number); if (canSee(c, actor)) return c; }
  const row = m.thread && getDb().prepare("SELECT c.* FROM case_mail_items i JOIN cases c ON c.id = i.case_id WHERE i.email = ? AND i.thread_id = ? AND i.state = 'linked' ORDER BY i.at DESC LIMIT 1").get(actor.email, m.thread);
  return row && canSee(row, actor) ? row : null;
}

/** Sender address → the open cases that name this contact. */
async function bySender(cases, actor) {
  const out = new Map(); let people;
  try { people = (await apps.get('contacts', '/contacts', actor)).items; } catch { return out; }
  const refs = getDb().prepare("SELECT case_id, ref FROM case_links WHERE kind = 'contact'").all();
  for (const p of people.filter((x) => x.email)) {
    const hits = cases.filter((c) => c.fields.includes(`"ref":"${p.number}"`) || refs.some((r) => r.case_id === c.id && r.ref === p.number));
    if (hits.length) out.set(p.email.toLowerCase(), [...(out.get(p.email.toLowerCase()) || []), ...hits]);
  }
  return out;
}
const address = (from) => (/<([^>]+)>/.exec(from)?.[1] || from).trim().toLowerCase();

const forModel = (c, senders) => ({ number: c.number, title: c.title, next_step: c.next_step, waiting_for: c.waiting_for, description: c.description.slice(0, 300),
  units: getDb().prepare("SELECT label FROM case_links WHERE case_id = ? AND kind = 'unit'").all(c.id).map((l) => l.label), mail: [...senders].filter(([, hits]) => hits.some((h) => h.id === c.id)).map(([a]) => a) });

function save(email, m, caseId, state, d, proposalId = null) {
  getDb().prepare('INSERT INTO case_mail_items (email, message_id, thread_id, case_id, state, sender, subject, at, summary, todo, due_on, created_at, proposal_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email, message_id) DO NOTHING')
    .run(email, m.id, m.thread || '', caseId, state, m.from.slice(0, 200), m.subject.slice(0, 300), m.date, d?.summary || '', d?.todo || '', d?.due_on || null, nowIso(), proposalId);
}

const day = (iso) => iso.slice(0, 10).split('-').reverse().join('.');
/** The note, and next step and due date of an open case. A due date somebody set stays; the note names the other one. */
function apply(caseId, item, actor) {
  const c = getDb().prepare('SELECT * FROM cases WHERE id = ?').get(caseId);
  const lines = [`E-Mail von ${item.sender}${item.at ? ` vom ${day(item.at)}` : ''}: ${item.summary}`, item.todo && `Zu tun: ${item.todo}`, item.due_on && `Termin laut E-Mail: ${day(item.due_on)}`];
  events.add(c.id, actor, { kind: 'comment', text: lines.filter(Boolean).join('\n') });
  if (CLOSED.has(c.phase) || !item.todo) return;
  const patch = { next_step: item.todo, ...(item.due_on && !c.due_on ? { due_on: item.due_on } : {}) };
  // a rule of the case type may refuse the change: the note is there all the same
  try { caseUpdate.update(c.number, { version: c.version, ...patch }, actor); } catch (e) { console.error(`[cases] ${c.number} aus E-Mail nicht geändert: ${e.message}`.slice(0, 200)); }
}

/** The suggestion an earlier mail of this conversation led to; after a "Nein" the conversation is not asked about again. */
const askedBefore = (m, email) => m.thread && getDb().prepare("SELECT p.id, p.state FROM case_mail_items i JOIN case_proposals p ON p.id = i.proposal_id WHERE i.email = ? AND i.thread_id = ? AND p.state <> 'accepted' ORDER BY i.at DESC LIMIT 1").get(email, m.thread);

/** No case fits at first sight: read the whole mail. → the case it belongs to after all, or null (kept as a suggestion or as none). */
async function unknown(m, raw, cases, senders, email) {
  const v = await triage.judge({ kind: 'E-Mail', from: m.from, subject: m.subject, text: read.newPart(raw) }, { cases: cases.map((c) => forModel(c, senders)), proposals: proposals.forModel(email), today: berlinDay() });
  if (v.decision === 'case') return cases.find((c) => c.number === v.number);
  tx(() => save(email, m, null, 'none', null, v.decision === 'proposal' ? v.proposal : v.decision === 'new' ? proposals.add(email, { ...v, kind: 'new' }) : null));
  return null;
}

async function run(email) {
  if (!isOn(email)) return;
  const actor = { email, role: 'admin', via: 'mail' };
  const fresh = (await mail.search(email, QUERY, 50)).filter((m) => !known(email, m.id)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, PER_RUN);
  if (!fresh.length) return;
  const sure = new Map(); for (const m of fresh) { const c = certain(m, actor); if (c) sure.set(m.id, c); }
  const asked = new Map(); for (const m of fresh) { const p = !sure.has(m.id) && askedBefore(m, email); if (p) asked.set(m.id, p); }
  const rest = fresh.filter((m) => !sure.has(m.id) && !asked.has(m.id) && m.snippet.length >= MIN_TEXT);
  const cases = rest.length ? openCases(email) : [];
  const senders = rest.length ? await bySender(cases, actor) : new Map();
  // no usable answer: the certain mails go on, the others come again in the next run
  const picked = await read.pick(rest, cases.map((c) => forModel(c, senders))).catch((e) => { console.error(`[cases] E-Mails nicht zugeordnet: ${e.message}`.slice(0, 200)); return null; });
  for (const m of fresh) {
    if (asked.has(m.id)) { save(email, m, null, 'none', null, asked.get(m.id).id); continue; }
    let c = sure.get(m.id) || cases.find((x) => x.number === picked?.cases.get(m.id));
    if (!c && !picked?.fresh.has(m.id)) { if (picked) save(email, m, null, 'none'); continue; }
    let raw; let d;
    // not readable or no answer: the same mail comes again in the next run
    try {
      raw = await gateway.callTool(email, 'google_gmail_get', { messageId: m.id });
      if (!c) c = await unknown(m, raw, cases, senders, email);
      if (!c) continue;
      d = await read.digest(raw, berlinDay());
    } catch (e) { console.error(`[cases] E-Mail nicht ausgewertet: ${e.message}`.slice(0, 200)); continue; }
    const own = senders.get(address(m.from)) || [];
    const linked = sure.has(m.id) || (own.length === 1 && own[0].id === c.id);
    tx(() => {
      save(email, m, c.id, linked ? 'linked' : 'suggested', d);
      if (linked) apply(c.id, { ...d, sender: m.from, at: m.date }, actor);
      mail.markNew(c.id, email);
    });
  }
}

/** A person (or their tool) decides about a suggestion: yes writes the note, no forgets it. */
function decide(ref, messageId, input, actor) {
  const c = load(ref, actor);
  if (typeof input.accept !== 'boolean') throw fail('accept fehlt (true oder false)');
  return tx(() => {
    const item = getDb().prepare("SELECT * FROM case_mail_items WHERE email = ? AND message_id = ? AND case_id = ? AND state = 'suggested'").get(actor.email, String(messageId), c.id);
    if (!item) throw fail('Dieser Vorschlag ist nicht mehr offen', 404);
    getDb().prepare('UPDATE case_mail_items SET state = ? WHERE email = ? AND message_id = ?').run(input.accept ? 'linked' : 'rejected', actor.email, item.message_id);
    if (input.accept) apply(c.id, item, actor);
    return { number: c.number, accepted: input.accept };
  });
}

module.exports = { run, decide, isOn, setOn, openCases, forModel };
