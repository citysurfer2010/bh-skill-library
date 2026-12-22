'use strict';
/** Change a case. Every change goes into the history; `version` stops silent overwriting. */
const { getDb, tx, nowIso } = require('./db');
const { fail } = require('./errors');
const { load, canSee } = require('./access');
const types = require('./types');
const tree = require('./tree');
const rules = require('./rules');
const events = require('./events');
const view = require('./view');
const parents = require('./parents');
const { anyOpen } = require('./open-payments');
const { fields, checkSubtype, raised } = require('./case-fields');

const TRACKED = ['title', 'description', 'priority', 'waiting_for', 'next_step', 'topic', 'due_on', 'remind_on', 'private'];
const subtypeName = (type, key) => type.subtypes.find((s) => s.key === key)?.label || key;
const byId = (id) => getDb().prepare('SELECT * FROM cases WHERE id = ?').get(id);
const closes = (phase) => phase === 'done' || phase === 'cancelled';

/** The status a closed case had before it was closed, read from its history. */
function statusBefore(c, type) {
  const rows = getDb().prepare("SELECT old_value, new_value FROM case_events WHERE case_id = ? AND field = 'status' ORDER BY id DESC").all(c.id);
  const open = (key) => { const s = types.statusOf(type, key); return s && !closes(s.phase) ? s : null; };
  const hit = rows.find((r) => open(r.old_value) && !open(r.new_value));
  return hit ? open(hit.old_value) : type.statuses[0];
}

/** A phase names a status only when it has exactly one, otherwise the caller has to say which. */
function onlyOf(type, phase) {
  const options = type.statuses.filter((s) => s.phase === phase);
  if (options.length > 1) throw fail(`„${types.PHASE_LABELS[phase]}“ hat mehrere Status: ${options.map((s) => `${s.label} (${s.key})`).join(', ')}. Bitte status angeben.`);
  return types.firstOf(type, phase);
}

/** status (key), reopen, phase (board) or another type → { status (null when it stays), restored } */
function targetStatus(type, c, input) {
  const before = closes(c.phase) ? statusBefore(c, type) : null;
  let s;
  if (input.status !== undefined) s = types.statusOf(type, input.status);
  else if (before && (input.reopen === true || input.phase === before.phase)) s = before;
  else if (input.phase !== undefined && input.phase !== c.phase) s = onlyOf(type, input.phase);
  else if (type.key !== c.type && types.statusOf(type, c.status)?.phase !== c.phase) s = types.firstOf(type, c.phase);
  else return { status: null };
  if (!s) throw fail('Diesen Status gibt es bei dieser Vorgangsart nicht');
  return { status: s.key === c.status ? null : s, restored: s.key === before?.key };
}

/** Field values the new type cannot take (other key or kind) are dropped. */
function fitting(values, from, to) {
  const kind = (type, key) => type.fields.find((f) => f.key === key)?.kind;
  return Object.fromEntries(Object.entries(values).filter(([key]) => kind(to, key) === kind(from, key)));
}

/** Private stays private below, and nobody hides the case of another person. → the cases below that turn private too */
function privacy(c, f, set, parent, actor) {
  if (parent?.private && f.private === 0) throw fail('Unter einem privaten Vorgang bleibt alles privat', 409);
  if (parent?.private && !c.private) set.private = 1;
  if (!set.private) return [];
  const below = tree.descendants(c.id);
  if ([c, ...below].some((d) => d.created_by !== actor.email)) throw fail('Privat geht nicht: Darunter liegen Vorgänge anderer Personen', 409);
  return below.filter((d) => !d.private);
}

function write(c, set, actor) {
  const all = { ...set, updated_by: actor.email, updated_at: nowIso(), version: c.version + 1 };
  const keys = Object.keys(all);
  getDb().prepare(`UPDATE cases SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => all[k]), c.id);
}

/** Status change of one case; `reason` stays only on closed ones. */
function moveTo(c, status, reason, actor) {
  const closed = closes(status.phase);
  write(c, { status: status.key, phase: status.phase, closed_at: closed ? (c.closed_at || nowIso()) : null, close_reason: closed ? reason : '' }, actor);
  events.add(c.id, actor, { kind: 'change', field: 'status', old: c.status, new: status.key, text: reason });
}

function log(c, set, from, type, actor) {
  const change = (field, old, now) => events.add(c.id, actor, { kind: 'change', field, old, new: now });
  for (const k of TRACKED) if (k in set) change(k, k === 'description' ? '' : c[k], k === 'description' ? '' : set[k]);
  if ('assignee_kind' in set || 'assignee_ref' in set || 'assignee_label' in set) change('assignee', view.who(c), view.who({ ...c, ...set }));
  if ('fields' in set) {
    const before = JSON.parse(c.fields); const after = JSON.parse(set.fields);
    // a contact is an object {ref, label}: compared and written by its parts, never as "[object Object]"
    const text = (v) => (typeof v === 'object' && v ? `${v.label} (${v.ref})` : v ?? '');
    const all = new Map([...from.fields, ...type.fields].map((x) => [x.key, x.label]));
    for (const [key, label] of all) if (text(before[key]) !== text(after[key])) change(label, text(before[key]), text(after[key]));
  }
  if ('subtype' in set) change('subtype', subtypeName(from, c.subtype), subtypeName(type, set.subtype));
  if ('type' in set) change('type', c.type, set.type);
  if ('parent_id' in set) change('parent', c.parent_id ? byId(c.parent_id).number : '', set.parent_id ? byId(set.parent_id).number : '');
}

function update(ref, input, actor) {
  return tx(() => {
    const c = load(ref, actor);
    if (!Number.isInteger(input.version)) throw fail('version fehlt (steht in cases.get und cases.list)');
    if (input.version !== c.version) throw fail('Jemand hat den Vorgang inzwischen geändert, bitte neu laden', 409, { code: 'version' });
    const type = types.get(input.type ?? c.type);
    if (!type) throw fail('Vorgangsart unbekannt');
    const from = types.get(c.type);
    const kept = fitting(JSON.parse(c.fields), from, type);
    const f = fields(input, type, actor, kept);
    if (type.key !== c.type) f.fields ??= JSON.stringify(kept);
    if (f.private !== undefined && f.private !== c.private && c.created_by !== actor.email) throw fail('Privat schalten kann nur, wer den Vorgang angelegt hat', 403);
    const set = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== c[k]));
    if (type.key !== c.type) {
      set.type = type.key;
      if (set.subtype === undefined && c.subtype && !type.subtypes.some((s) => s.key === c.subtype)) set.subtype = '';
    }
    if (set.subtype) checkSubtype(type, set.subtype);
    const { status, restored } = targetStatus(type, c, input);
    const values = JSON.parse(set.fields ?? c.fields);
    const priority = set.fields && input.priority === undefined ? raised(type, values, c.priority) : null;
    if (priority) set.priority = priority;
    // preconditions of the status (e.g. "sent" only after approval, with method and date)
    if (status) rules.checkStatus(type, status, restored ? null : c.status, values);
    else if (set.fields) rules.checkStatus(type, types.statusOf(type, c.status), null, values);
    if (set.topic !== undefined || set.type) rules.moveDue(set, c, from, type, input);
    const phase = status?.phase ?? c.phase;
    const closed = closes(phase);
    const reason = String(input.close_reason || '').trim().slice(0, 500);
    if (status?.phase === 'cancelled' && !reason) throw fail('Abbrechen geht nur mit Grund', 400, { code: 'reason' });
    const parent = input.parent !== undefined ? (input.parent ? load(input.parent, actor) : null) : (c.parent_id ? byId(c.parent_id) : null);
    const ownLife = !!type.extra.parent?.independent;
    if (input.parent !== undefined) {
      if (parent) tree.checkParent(c, parent, { open: !closed && !ownLife });
      if ((parent?.id ?? null) !== c.parent_id) set.parent_id = parent?.id ?? null;
    } else if (status && !closed && tree.isClosed(c) && parent) tree.checkParent(c, parent, { open: !ownLife });
    if (input.parent !== undefined || set.type) parents.require(type, parent);
    if (!closed && (set.type || set.parent_id !== undefined || tree.isClosed(c)) && parents.openOne(type, parent, actor, c.id)) throw fail(`Dazu gibt es schon einen offenen Vorgang „${type.label}“`, 409);
    const hidden = privacy(c, f, set, parent, actor);
    // closing a main case takes its open sub cases along, only after the person agreed
    const { along: open, stay } = status && closed ? parents.openBelow(c.id) : { along: [], stay: [] };
    if (stay.length && input.keep_open_children !== true) {
      const name = types.get(stay[0].type).label;
      throw fail(`Es gibt noch offene Vorgänge „${name}“. Trotzdem abschließen? Sie bleiben offen.`, 409, { code: 'open_independent' });
    }
    if (open.length && input.close_children !== true) {
      throw fail(open.length === 1 ? '1 Untervorgang ist noch offen. Mitschließen?' : `${open.length} Untervorgänge sind noch offen. Alle mitschließen?`, 409, { code: 'open_children', open: open.length });
    }
    if (open.some((d) => !canSee(d, actor))) throw fail('Darunter liegt ein privater Vorgang einer anderen Person, der noch offen ist', 409, { code: 'private_children' });
    // closing with money still to pay only after the person said so, in the browser
    if (status && closed && anyOpen([c, ...open]) && !(actor.via === 'web' && input.keep_open_payment === true)) {
      throw fail(actor.via === 'web' ? 'Eine Zahlung ist noch offen. Trotzdem abschließen? Sie bleibt in BH Finanzen offen.' : 'Eine Zahlung ist noch offen. Abschließen geht nur im Browser nach Rückfrage.', 409, { code: 'open_payment' });
    }
    if (status) rules.checkClose(type, status, c.status, reason);
    const along = open.map((d) => { const t = types.get(d.type); const next = types.firstOf(t, phase); rules.checkClose(t, next, d.status, reason); return [d.id, next]; });
    for (const [id, next] of along) moveTo(byId(id), next, reason, actor);
    if (Object.keys(set).length) {
      write(c, set, actor);
      log(c, set, from, type, actor);
    }
    for (const d of hidden.map((x) => byId(x.id))) {
      write(d, { private: 1 }, actor);
      events.add(d.id, actor, { kind: 'change', field: 'private', old: 0, new: 1 });
    }
    if (status) moveTo(byId(c.id), status, reason, actor);
    return view.detail(byId(c.id), actor);
  });
}

module.exports = { update };
