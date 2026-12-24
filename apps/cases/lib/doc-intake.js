'use strict';
/**
 * New documents in BH DMS → their cases, for people who switched the intake on. Certain: the case number in brackets in the text, the mail it
 * came with, or a file number that only one open case has. Everything else is asked (lib/triage.js) and only suggested.
 */
const { getDb, nowIso, tx } = require('./db');
const { load } = require('./access');
const { berlinDay } = require('./dates');
const apps = require('./apps');
const links = require('./links');
const proposals = require('./proposals');
const triage = require('./triage');
const { forModel, isOn, openCases } = require('./mail-intake');

const PER_RUN = 15;
const DAYS = 4;
const bare = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const save = (email, d, state, caseId = null, proposalId = null) => getDb().prepare('INSERT INTO case_doc_items (email, number, title, sender, state, case_id, proposal_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(email, number) DO NOTHING')
  .run(email, d.number, String(d.title || '').slice(0, 200), String(d.sender_name || '').slice(0, 160), state, caseId, proposalId, nowIso());

/** File numbers a case names in its fields (claim, court, customer number): long enough and with digits, so that it cannot be a word. */
const fileNumbers = (c) => Object.values(JSON.parse(c.fields)).filter((v) => typeof v === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(v)).map(bare).filter((v) => v.length >= 8 && (v.match(/\d/g) || []).length >= 5);

function certain(d, cases, actor) {
  const text = `${d.title}\n${d.summary}\n${d.text}`;
  const number = /\[(V\d{6})\]/.exec(text)?.[1];
  if (number) try { return load(number, actor); } catch { /* not a case of this person */ }
  const packed = bare(text);
  const hits = cases.filter((c) => fileNumbers(c).some((v) => packed.includes(v)));
  return hits.length === 1 ? hits[0] : null;
}

async function one(d, email, actor) {
  if (getDb().prepare("SELECT 1 FROM case_links WHERE kind = 'document' AND ref = ?").get(d.number)) { save(email, d, 'linked'); return; }
  // what came with a mail follows it
  const mail = d.mail_id && getDb().prepare('SELECT i.state, i.case_id, p.id AS proposal, p.state AS asked FROM case_mail_items i LEFT JOIN case_proposals p ON p.id = i.proposal_id WHERE i.email = ? AND i.message_id = ?').get(email, d.mail_id);
  if (mail?.asked === 'open') { save(email, d, 'proposed', null, mail.proposal); return; }
  if (mail?.asked === 'rejected' || mail?.state === 'rejected') { save(email, d, 'none'); return; }
  const cases = openCases(email);
  const c = mail?.state === 'linked' ? getDb().prepare('SELECT * FROM cases WHERE id = ?').get(mail.case_id) : certain(d, cases, actor);
  if (c) { tx(() => { links.add(c, { kind: 'document', ref: d.number, label: [d.sender_name, d.title].filter(Boolean).join(': ') }, actor); save(email, d, 'linked', c.id); }); return; }
  const v = await triage.judge({ kind: 'Dokument', from: d.sender_name, subject: d.title, text: `${d.summary}\n${d.text}`.slice(0, 6000) },
    { cases: cases.map((x) => forModel(x, new Map())), proposals: proposals.forModel(email), today: berlinDay() });
  tx(() => {
    if (v.decision === 'none') { save(email, d, 'none'); return; }
    const id = v.decision === 'proposal' ? v.proposal : proposals.add(email, v.decision === 'case' ? { kind: 'link', case_id: cases.find((x) => x.number === v.number).id, title: d.title || d.number, reason: v.reason } : { ...v, kind: 'new' });
    save(email, d, 'proposed', null, id);
  });
}

async function run(email) {
  if (!isOn(email)) return;
  const actor = { email, role: 'admin', via: 'document' };
  const { items } = await apps.get('dms', `/documents/recent?days=${DAYS}`, actor);
  const known = getDb().prepare('SELECT 1 FROM case_doc_items WHERE email = ? AND number = ?');
  // one after the other: the next document must see the suggestion the last one made
  for (const d of items.filter((x) => !known.get(email, x.number)).slice(0, PER_RUN)) {
    try { await one(d, email, actor); } catch (e) { console.error(`[cases] Dokument ${d.number} nicht geprüft: ${e.message}`.slice(0, 200)); }
  }
}

module.exports = { run };
