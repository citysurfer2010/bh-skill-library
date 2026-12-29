'use strict';
/**
 * "Aktionen": what a person has to do in a case and how. Stored ones (a mail draft to send, a page to open, something to tick off)
 * and those that follow from the state of the case (mail to assign, payment, missing date, next step). Nothing is done here by itself.
 */
const { getDb, tx, nowIso } = require('./db');
const { fail } = require('./errors');
const { load } = require('./access');
const types = require('./types');
const events = require('./events');
const { isDay, dueClass } = require('./dates');
const { anyOpen } = require('./open-payments');
const proposals = require('./proposals');

const KINDS = ['mail', 'link', 'todo'];
const OPEN = ['open', 'in_progress', 'waiting'];
const text = (v, max) => String(v ?? '').trim().slice(0, max);

const rows = (caseId) => getDb().prepare('SELECT * FROM case_tasks WHERE case_id = ? ORDER BY done_at IS NOT NULL, sort, id').all(caseId);
const row = (c, id) => { const t = getDb().prepare('SELECT * FROM case_tasks WHERE id = ? AND case_id = ?').get(Number(id) || 0, c.id); if (!t) throw fail('Aktion nicht gefunden', 404); return t; };
/** A draft lies in one mailbox: only its owner can send it and learns its id. */
const stored = (t, viewer) => ({ id: t.id, kind: t.kind, title: t.title, detail: t.detail, due_on: t.due_on, url: t.url, done_at: t.done_at, reason: t.reason, sent: !!t.sent, ...(t.kind === 'mail' ? { own: t.created_by === viewer.email, ...(t.created_by === viewer.email ? { draft_id: t.draft_id } : {}) } : {}) });

/** The payments that are open now: a later one asks again. */
const paymentKey = (c) => `payment:${getDb().prepare('SELECT finance_id FROM case_payments WHERE case_id = ? AND paid_on IS NULL ORDER BY finance_id').all(c.id).map((p) => p.finance_id).join(',')}`;
const keyOf = (c, task) => ({ payment: () => paymentKey(c), date: () => `date:${task.field}`, plan: () => 'plan' }[task.kind]?.() || '');

/** What follows from the state of the case. */
function derived(c, viewer, hasStored) {
  const type = types.get(c.type); const out = []; const fields = JSON.parse(c.fields);
  for (const m of getDb().prepare("SELECT message_id, sender, subject, summary FROM case_mail_items WHERE case_id = ? AND email = ? AND state = 'suggested' ORDER BY at").all(c.id, viewer.email)) {
    out.push({ kind: 'assign', message: m.message_id, title: `E-Mail zuordnen: ${m.subject || 'Ohne Betreff'}`, detail: [m.sender.replace(/\s*<.*>/, '').replace(/"/g, ''), m.summary].filter(Boolean).join(': ') });
  }
  for (const d of proposals.documentsFor(c, viewer.email)) out.push({ kind: 'assign', proposal: d.id, title: `Dokument zuordnen: ${d.title || d.number}`, detail: [d.sender, d.reason].filter(Boolean).join(': '), url: `/dms/d/${d.number}` });
  const pays = anyOpen([c]);
  if (pays) out.push({ kind: 'payment', title: 'Zahlung prüfen und bezahlen', detail: 'Angaben prüfen, freigeben, dann den QR-Code mit der Banking-App scannen.' });
  // the due date is met by a day somebody has to enter once it is out (statement: proof of receipt)
  const met = type.due_rule?.met_by && type.fields.find((f) => f.key === type.due_rule.met_by);
  const proof = met && !fields[met.key] && !!types.statusOf(type, c.status)?.requires;
  if (proof) out.push({ kind: 'date', field: met.key, title: met.key === 'received_on' ? 'Eintragen, wann die Abrechnung angekommen ist' : `Datum eintragen: ${met.label}`, detail: 'Datum aus der Sendungsverfolgung oder der Antwort des Empfängers.' });
  if (!hasStored && !pays && !proof && c.next_step) out.push({ kind: 'next', title: c.next_step, detail: '' });
  if (!hasStored && !out.length && (c.phase !== 'waiting' || dueClass(c.due_on, false))) out.push({ kind: 'plan', title: 'Nächsten Schritt festlegen', detail: 'Für diesen Vorgang steht noch nicht fest, was zu tun ist.' });
  return out;
}

/** → { open, done } of one case; a closed case asks for nothing. */
function list(c, viewer) {
  const skipped = new Set(rows(c.id).filter((t) => t.skip_key).map((t) => t.skip_key));
  const all = rows(c.id).map((t) => stored(t, viewer));
  if (!OPEN.includes(c.phase)) return { open: [], done: all.filter((t) => t.done_at) };
  const byDay = (a, b) => (a.due_on || '9999').localeCompare(b.due_on || '9999'); // the rest keeps its order
  const open = all.filter((t) => !t.done_at);
  // a mail that has just come in is not late because its case is
  const due = (t) => { const day = t.kind === 'assign' ? null : t.due_on || c.due_on; return { ...t, due_on: day, due_class: dueClass(day, false) }; };
  return { open: [...open, ...derived(c, viewer, open.length > 0).filter((t) => !skipped.has(keyOf(c, t)))].map(due).sort(byDay), done: all.filter((t) => t.done_at) };
}

/** On the same day, or without one: money first, a case without a plan last. */
const RANK = ['payment', 'mail', 'link', 'date', 'proposal', 'assign', 'todo', 'next', 'plan'];
/** Matters that need a case. They have none yet, so any filter but the words hides them. */
function suggested({ q, ...filter }, viewer) {
  if (Object.values(filter).some(Boolean)) return [];
  const words = text(q, 100).toLowerCase().split(/\s+/).filter(Boolean);
  return proposals.list(viewer.email).filter((p) => words.every((w) => `${p.title} ${p.description}`.toLowerCase().includes(w)))
    .map((p) => ({ kind: 'proposal', proposal: p.id, title: `Vorgang anlegen: ${p.title}`, detail: p.reason, due_on: null, due_class: null, case: null, suggestion: p }));
}
/** Everything I have to do, over all cases that are mine; the earliest first. */
function mine(filter, viewer) {
  const query = require('./query');
  const cases = query.list({ ...filter, who: 'me', phase: OPEN.join(',') }, viewer).items;
  const items = cases.flatMap((x) => list(load(x.number, viewer), viewer).open.map((task) => ({ ...task, case: { number: x.number, title: x.title, type_label: x.type_label, icon: x.icon, version: x.version, next_step: x.next_step } })));
  items.push(...suggested(filter, viewer));
  return { total: items.length, items: items.sort((a, b) => (a.due_on || '9999').localeCompare(b.due_on || '9999') || RANK.indexOf(a.kind) - RANK.indexOf(b.kind)) };
}

function check(input, before = {}) {
  const t = { title: input.title === undefined ? before.title : text(input.title, 200), detail: input.detail === undefined ? before.detail || '' : text(input.detail, 1000),
    due_on: input.due_on === undefined ? before.due_on || null : text(input.due_on, 10) || null };
  if (!t.title) throw fail('Was ist zu tun?');
  if (t.due_on && !isDay(t.due_on)) throw fail('Datum bitte als TT.MM.JJJJ');
  return t;
}

/** kind mail needs draft_id (Gmail draft of the acting person), kind link needs url (https). */
function add(ref, input, actor) {
  const view = require('./view');
  return tx(() => {
    const c = load(ref, actor); const kind = input.kind || 'todo'; const t = check(input);
    if (!KINDS.includes(kind)) throw fail(`Art der Aktion: ${KINDS.join(', ')}`);
    const draft = kind === 'mail' ? text(input.draft_id, 100) : ''; const url = kind === 'link' ? text(input.url, 1000) : '';
    if (kind === 'mail' && !/^[\w-]+$/.test(draft)) throw fail('Der E-Mail-Entwurf fehlt (draft_id)');
    if (kind === 'link' && !/^(https:\/\/|\/(?![\\/]))/.test(url)) throw fail('Adresse mit https:// angeben');
    const sort = getDb().prepare('SELECT coalesce(max(sort), 0) + 1 AS n FROM case_tasks WHERE case_id = ?').get(c.id).n;
    getDb().prepare('INSERT INTO case_tasks (case_id, kind, title, detail, due_on, url, draft_id, sort, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(c.id, kind, t.title, t.detail, t.due_on, url, draft, sort, actor.email, nowIso());
    events.add(c.id, actor, { kind: 'task', new: 'Angelegt', text: t.title });
    return view.detail(c, actor);
  });
}

function finish(c, t, actor, how = 'Erledigt', reason = '') {
  getDb().prepare('UPDATE case_tasks SET done_at = ?, done_by = ?, reason = ?, sent = ? WHERE id = ?').run(nowIso(), actor.email, reason, how === 'Gesendet' ? 1 : 0, t.id);
  events.add(c.id, actor, { kind: 'task', new: how, text: `${t.title}${reason ? `\nGrund: ${reason}` : ''}` });
}

/** "Nicht machen": { action: id } or, for a derived one, { kind, field }, always with a reason. Taking it back is change({ done: false }). */
function skip(ref, input, actor) {
  const view = require('./view');
  return tx(() => {
    const c = load(ref, actor); const reason = text(input.reason, 500);
    if (!reason) throw fail('Bitte den Grund angeben');
    if (input.action !== undefined) {
      const t = row(c, input.action);
      if (t.done_at) throw fail('Diese Aktion ist schon abgeschlossen', 409);
      finish(c, t, actor, 'Nicht gemacht', reason);
      return view.detail(c, actor);
    }
    const t = list(c, actor).open.find((x) => !x.id && x.kind === input.kind && (x.kind !== 'date' || x.field === input.field));
    if (!t || t.kind === 'assign') throw fail('Aktion nicht gefunden', 404);
    // the next step leaves its field; as a stored action it can be taken up again
    if (t.kind === 'next') require('./case-update').update(c.number, { version: c.version, next_step: '' }, actor);
    const { lastInsertRowid } = getDb().prepare("INSERT INTO case_tasks (case_id, kind, title, detail, skip_key, created_by, created_at) VALUES (?, 'todo', ?, ?, ?, ?, ?)").run(c.id, t.title, t.detail, keyOf(c, t), actor.email, nowIso());
    finish(c, { ...t, id: lastInsertRowid }, actor, 'Nicht gemacht', reason);
    return view.detail(c, actor);
  });
}

/** { title, detail, due_on, done } or { remove: true }. */
function change(ref, id, input, actor) {
  const view = require('./view');
  return tx(() => {
    const c = load(ref, actor); const t = row(c, id); const next = check(input, t);
    if (input.remove === true) {
      getDb().prepare('DELETE FROM case_tasks WHERE id = ?').run(t.id);
      events.add(c.id, actor, { kind: 'task', new: 'Entfernt', text: t.title });
      return view.detail(c, actor);
    }
    getDb().prepare('UPDATE case_tasks SET title = ?, detail = ?, due_on = ? WHERE id = ?').run(next.title, next.detail, next.due_on, t.id);
    if (input.done === true && !t.done_at) finish(c, next.title === t.title ? t : { ...t, ...next }, actor);
    if (input.done === false && t.done_at) {
      if (t.sent) throw fail('Die E-Mail ist schon gesendet', 409);
      // a derived action comes back by itself once nothing says it was skipped
      if (t.skip_key) getDb().prepare('DELETE FROM case_tasks WHERE id = ?').run(t.id);
      else getDb().prepare("UPDATE case_tasks SET done_at = NULL, done_by = '', reason = '' WHERE id = ?").run(t.id);
      events.add(c.id, actor, { kind: 'task', new: 'Wieder offen', text: next.title });
    }
    return view.detail(c, actor);
  });
}

module.exports = { list, mine, add, change, skip, finish, row };
