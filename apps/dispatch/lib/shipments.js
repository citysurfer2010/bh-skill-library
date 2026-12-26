'use strict';
/** Create, change, discard and read shipments. Sending lives in send.js, never here. */
const { getDb, tx, nowIso, addEvent } = require('./db');
const { fail } = require('./errors');
const rules = require('./rules');
const files = require('./files');
const settings = require('./settings');
const { sources, fillContacts } = require('./sources');
const { detail } = require('./views');

const KINDS = ['Nebenkostenabrechnung', 'Brief', 'Kündigung', 'Rechnung', 'Sonstiges'];
const WORDS = { title: 'Titel', kind: 'Art', subject: 'Betreff', body: 'Text', amount_cents: 'Betrag', due_on: 'Frist', case_ref: 'Vorgang', unit_key: 'Wohnung', context: 'Wohnung', email_on: 'E-Mail', post_on: 'Post', registered: 'Versandart', color: 'Druck', duplex: 'Papier' };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const text = (v, max) => String(v ?? '').trim().slice(0, max);

const rows = {
  recipients: (id) => getDb().prepare('SELECT * FROM recipients WHERE shipment_id = ? ORDER BY id').all(id).map((r) => ({ ...r })),
  attachments: (id) => getDb().prepare('SELECT * FROM attachments WHERE shipment_id = ? ORDER BY main DESC, id').all(id).map((r) => ({ ...r })),
  deliveries: (id) => getDb().prepare('SELECT * FROM deliveries WHERE shipment_id = ? ORDER BY id').all(id).map((r) => ({ ...r })),
  events: (id) => getDb().prepare('SELECT at, actor, text FROM events WHERE shipment_id = ? ORDER BY id').all(id).map((r) => ({ ...r })),
};

/** VS-0001 or numeric id → the row with its parts, or 404. */
function load(ref) {
  const s = String(ref ?? '').toUpperCase(); const db = getDb();
  const row = /^VS-\d{4,}$/.test(s) ? db.prepare('SELECT * FROM shipments WHERE number = ?').get(s) : db.prepare('SELECT * FROM shipments WHERE id = ?').get(Number(s) || 0);
  if (!row) throw fail('Sendung nicht gefunden', 404);
  return { s: { ...row }, recipients: rows.recipients(row.id), attachments: rows.attachments(row.id), deliveries: rows.deliveries(row.id) };
}

/** How the letter is printed: no way of its own, so the preselection of the ways stays. */
const print = (input) => Object.fromEntries(['color', 'duplex'].filter((k) => input[k] !== undefined).map((k) => [k, input[k] === true || input[k] === 1 ? 1 : 0]));

/** Plain content fields of the input, validated. */
function fields(input) {
  const out = {};
  for (const [k, max] of Object.entries({ title: 200, subject: 200, body: 8000, case_ref: 12, context: 200, unit_key: 120, tenant: 80 })) if (input[k] !== undefined) out[k] = text(input[k], max);
  if (out.subject !== undefined) out.subject = out.subject.replace(/[\r\n]+/g, ' ');
  if (input.body_format !== undefined) { if (!['text', 'markup'].includes(input.body_format)) throw fail('body_format: text oder markup'); out.body_format = input.body_format; }
  if (input.kind !== undefined) { if (!KINDS.includes(input.kind)) throw fail(`Art: ${KINDS.join(', ')}`); out.kind = input.kind; }
  if (out.case_ref && !/^V\d{6}$/.test(out.case_ref)) throw fail('Vorgang wie V000001');
  if (input.amount_cents !== undefined) {
    const v = input.amount_cents === null || input.amount_cents === '' ? null : input.amount_cents;
    if (v !== null && (!Number.isInteger(v) || Math.abs(v) > 1e11)) throw fail('Betrag in ganzen Cent');
    out.amount_cents = v;
  }
  for (const k of ['due_on', 'period_from', 'period_to']) {
    if (input[k] === undefined) continue;
    const v = input[k] || null; if (v && !DAY.test(v)) throw fail('Datum als JJJJ-MM-TT'); out[k] = v;
  }
  return out;
}

function recipient(r) {
  const out = { contact: text(r.contact, 7).toUpperCase(), name: text(r.name, 160).replace(/[\r\n]+/g, ' '), email: text(r.email, 200), street: text(r.street, 160), zip: text(r.zip, 12), city: text(r.city, 80), country: text(r.country, 60) || 'Deutschland' };
  if (out.contact && !/^C\d{6}$/.test(out.contact)) throw fail('Kontakt wie C000001');
  if (!out.name) throw fail('Empfänger ohne Namen');
  if (out.email && !rules.EMAIL.test(out.email)) throw fail(`Keine gültige E-Mail-Adresse: ${out.email}`);
  return out;
}

async function recipientsOf(list, user) {
  if (!Array.isArray(list) || list.length > 10) throw fail('Empfänger als Liste (höchstens 10)');
  return (await fillContacts(list, user)).map(recipient);
}

const insert = (table, row) => getDb().prepare(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`).run(...Object.values(row));
const update = (table, id, set) => getDb().prepare(`UPDATE ${table} SET ${Object.keys(set).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(set), id);
const channelRow = (d) => ({ email_on: d.email_on ? 1 : 0, post_on: d.post_on ? 1 : 0, registered: d.registered });

/** Chosen ways; only the given ones change, and from then on the rule stays out of the way. */
function channels(input) {
  const out = {};
  for (const k of ['email_on', 'post_on']) if (input[k] !== undefined) out[k] = input[k] === true || input[k] === 1 ? 1 : 0;
  if (input.registered !== undefined) {
    if (!['none', 'einwurf', 'einschreiben'].includes(input.registered)) throw fail('registered: none, einwurf oder einschreiben');
    out.registered = input.registered;
  }
  return out;
}

async function create(input, user) {
  if (rules.isAuto(input.external_key) && user.via !== 'auto') throw fail(`external_key „${rules.AUTO}…“ ist für die App selbst`, 403);
  if (input.external_key) {
    const key = String(input.external_key).slice(0, 120);
    // a statement of BH Immobilien is one letter, whoever of the admins hands it over
    const known = key.startsWith('properties:') ? getDb().prepare('SELECT number FROM shipments WHERE external_key = ? ORDER BY id LIMIT 1').get(key)
      : getDb().prepare('SELECT number FROM shipments WHERE created_by = ? AND external_key = ?').get(user.email, key);
    if (known) return { ...detail(known.number), duplicate: true };
  }
  const f = fields(input);
  f.title = f.title || f.subject; // another app may name only the subject
  if (!f.title) throw fail('Titel fehlt');
  const list = await recipientsOf(input.recipients || [], user);
  const docs = await sources(input.attachments || [], user);
  const conf = settings.get();
  const chosen = channels(input);
  const ways = { ...rules.defaults(list, f.amount_cents ?? null, conf), ...chosen };
  // Post switched on by hand without a word about registered mail: the usual default. „none“ said explicitly stays.
  if (chosen.post_on && chosen.registered === undefined && ways.registered === 'none') ways.registered = conf.registered;
  const at = nowIso(); const stored = [];
  try {
    const id = tx(() => {
      const row = { kind: 'Brief', ...f, valid_until: rules.untilOf(input), subject: rules.caseSubject(f.subject || f.title, f.case_ref), ...channelRow(ways), ...print(input), channels_manual: Object.keys(chosen).length ? 1 : 0, external_key: input.external_key ? String(input.external_key).slice(0, 120) : null, created_by: user.email, created_at: at, updated_at: at };
      const newId = Number(insert('shipments', row).lastInsertRowid);
      update('shipments', newId, { number: `VS-${String(newId).padStart(4, '0')}` });
      for (const r of list) insert('recipients', { shipment_id: newId, ...r });
      docs.forEach((d, i) => { const file = files.store(d.bytes); stored.push(file); insert('attachments', { shipment_id: newId, file, name: d.name, size: d.size, pages: d.pages, sha256: d.sha256, document_ref: d.document_ref, main: i === 0 ? 1 : 0 }); });
      addEvent(newId, user.email, `Angelegt${user.via === 'api' ? ' (Werkzeug)' : ''}`);
      return newId;
    });
    return detail(id);
  } catch (e) { stored.forEach(files.remove); throw e; }
}

/** input.version is required. Content or recipient changes take "Geprüft" away; so does any change by an app or tool. */
async function change(ref, input, user) {
  const before = load(ref);
  rules.keepTools(before.s, user);
  const f = fields(input); const ways = channels(input);
  if (f.title === '') throw fail('Titel fehlt');
  if (f.subject === '') throw fail('Betreff fehlt');
  const list = input.recipients !== undefined ? await recipientsOf(input.recipients, user) : null;
  const docs = input.attachments !== undefined ? await sources(input.attachments, user) : null;
  const gone = []; const stored = [];
  try {
    tx(() => {
      const { s, recipients, deliveries } = load(ref);
      if (!Number.isInteger(input.version)) throw fail('version fehlt');
      if (input.version !== s.version) throw fail('Die Sendung wurde inzwischen geändert, bitte neu laden', 409, { code: 'version' });
      if (s.discarded_at) throw fail('Die Sendung ist verworfen', 409);
      const caseRef = f.case_ref ?? s.case_ref;
      if (f.subject !== undefined || f.case_ref !== undefined) f.subject = rules.caseSubject(f.subject ?? s.subject, caseRef, s.case_ref);
      const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== s[k]));
      const strip = (r) => recipient(r);
      const people = list && JSON.stringify(list) !== JSON.stringify(recipients.map(strip));
      if (rules.isLocked(deliveries) && (Object.keys(changed).length || people || docs)) throw fail('Nach dem ersten Versand bleiben Inhalt, Empfänger und Dokumente unverändert', 409);
      const content = Object.keys(changed).length > 0 || people || !!docs;
      const set = { ...changed, ...Object.fromEntries(Object.entries({ ...ways, ...print(input) }).filter(([k, v]) => v !== s[k])) };
      if (!content && !Object.keys(set).length) return;
      const manual = s.channels_manual || Object.keys(ways).length > 0;
      const now = list || recipients;
      // the preselection follows amount and recipients as long as nobody has chosen the ways by hand
      if (!manual && (people || 'amount_cents' in changed)) Object.assign(set, channelRow(rules.defaults(now, 'amount_cents' in changed ? changed.amount_cents : s.amount_cents, settings.get())));
      if (ways.post_on && !s.post_on && ways.registered === undefined) set.registered = settings.get().registered;
      if (manual) set.channels_manual = 1;
      if (content || user.via === 'api') Object.assign(set, { reviewed_by: null, reviewed_at: null });
      if (people) {
        getDb().prepare("DELETE FROM deliveries WHERE shipment_id = ? AND state = 'geplant'").run(s.id);
        getDb().prepare('DELETE FROM recipients WHERE shipment_id = ?').run(s.id);
        for (const r of list) insert('recipients', { shipment_id: s.id, ...r });
      }
      if (docs) {
        gone.push(...before.attachments.map((a) => a.file));
        getDb().prepare('DELETE FROM attachments WHERE shipment_id = ?').run(s.id);
        docs.forEach((d, i) => { const file = files.store(d.bytes); stored.push(file); insert('attachments', { shipment_id: s.id, file, name: d.name, size: d.size, pages: d.pages, sha256: d.sha256, document_ref: d.document_ref, main: i === 0 ? 1 : 0 }); });
      }
      // a letter or mail that was only planned disappears with its way
      for (const [k, channel] of [['email_on', 'email'], ['post_on', 'post']]) if (set[k] === 0) getDb().prepare("DELETE FROM deliveries WHERE shipment_id = ? AND channel = ? AND state = 'geplant'").run(s.id, channel);
      update('shipments', s.id, { ...set, version: s.version + 1, updated_at: nowIso() });
      const what = [...new Set([...Object.keys(set).map((k) => WORDS[k]), people && 'Empfänger', docs && 'Dokument'].filter(Boolean))].join(', ');
      addEvent(s.id, user.email, `Geändert${what ? `: ${what}` : ''}${user.via === 'api' ? ' (Werkzeug)' : ''}${content && s.reviewed_at ? ', „Geprüft“ aufgehoben' : ''}`);
    });
  } catch (e) { stored.forEach(files.remove); throw e; }
  gone.forEach(files.remove);
  return detail(ref);
}

/** "Geprüft": only by a person in the browser (the route enforces it), for exactly this version; "Versenden" sets it with its confirmation. */
function review(ref, input, user) {
  return tx(() => {
    const { s, recipients, attachments, deliveries } = load(ref);
    if (input.version !== s.version) throw fail('Die Sendung wurde inzwischen geändert, bitte neu laden', 409, { code: 'version' });
    const on = input.reviewed === true;
    if (on) {
      if (s.discarded_at) throw fail('Die Sendung ist verworfen', 409);
      const problems = rules.blockers(s, recipients, attachments);
      if (problems.length && !rules.isLocked(deliveries)) throw fail(problems.join(' · '), 409);
    }
    update('shipments', s.id, { reviewed_by: on ? user.email : null, reviewed_at: on ? nowIso() : null, version: s.version + 1, updated_at: nowIso() });
    // the entry says which file was seen
    addEvent(s.id, user.email, on ? `Geprüft: ${attachments.map((a) => `${a.name} (${a.sha256.slice(0, 12)})`).join(', ') || 'ohne PDF'}` : '„Geprüft“ zurückgenommen');
    return detail(s.id);
  });
}

function discard(ref, user) {
  return tx(() => {
    const { s, deliveries } = load(ref);
    rules.keepTools(s, user);
    if (deliveries.some((d) => ['läuft', 'gesendet', 'zugestellt', 'unklar', 'angehalten'].includes(d.state))) throw fail('Schon (vielleicht) versendet, nicht mehr verwerfbar', 409);
    getDb().prepare("DELETE FROM deliveries WHERE shipment_id = ? AND state = 'geplant'").run(s.id);
    if (!s.discarded_at) { update('shipments', s.id, { discarded_at: nowIso(), reviewed_by: null, reviewed_at: null, version: s.version + 1, updated_at: nowIso() }); addEvent(s.id, user.email, 'Verworfen'); }
    return detail(s.id);
  });
}

module.exports = { KINDS, create, change, review, discard, load, rows, update };
