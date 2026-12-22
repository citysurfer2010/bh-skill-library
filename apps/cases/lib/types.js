'use strict';
/** Case types as data. Every status belongs to exactly one phase; "cancelled" exists for all types and is not listed. */
const { getDb, tx } = require('./db');
const { fail } = require('./errors');
const { PHASES, JSON_COLS } = require('./type-seed');
const { slug, GROUPS } = require('./type-data');

const PHASE_LABELS = { open: 'Offen', in_progress: 'In Arbeit', waiting: 'Wartet auf andere', done: 'Erledigt', cancelled: 'Abgebrochen' };
const ICONS = ['building', 'receipt', 'tool', 'key', 'file', 'percent', 'euro', 'users', 'code', 'folder'];
const FIELD_KINDS = ['text', 'date', 'year', 'number', 'money', 'contact', 'choice', 'sum'];
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const CANCELLED = { key: 'cancelled', label: PHASE_LABELS.cancelled, phase: 'cancelled' };

const parse = (r) => (r ? { ...r, active: !!r.active, group: r.grp || 'Sonstiges', ...Object.fromEntries(JSON_COLS.map((c) => [c, JSON.parse(r[c])])) } : null);
const get = (key) => parse(getDb().prepare('SELECT * FROM case_types WHERE key = ?').get(String(key || '')));
const list = () => getDb().prepare('SELECT * FROM case_types ORDER BY sort, label').all().map(parse);
const statusOf = (type, key) => (key === 'cancelled' ? CANCELLED : type.statuses.find((s) => s.key === key) || null);
const firstOf = (type, phase) => (phase === 'cancelled' ? CANCELLED : type.statuses.find((s) => s.phase === phase));

const texts = (v, max) => [].concat(v || []).map((s) => String(s).trim().slice(0, 200)).filter(Boolean).slice(0, max);

function extras(f) {
  if (f.kind === 'contact') return f.create === 'company' ? { create: 'company' } : {};
  if (f.kind === 'choice') {
    const options = texts(f.options, 20);
    if (!options.length) throw fail('Auswahlfeld: Werte angeben');
    return { options };
  }
  if (f.kind !== 'sum') return {};
  const terms = texts(f.terms, 20);
  if (!terms.length || !terms.every((t) => /^-?[a-z][a-z0-9_]*!?$/.test(t))) throw fail('Rechenfeld: Kürzel von Betragsfeldern angeben, „-“ zieht ab');
  return { terms, positive: String(f.positive || 'Plus').slice(0, 30), negative: String(f.negative || 'Minus').slice(0, 30) };
}

function dueRule(r) {
  if (!r) return null;
  const whole = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  if (!whole(r.years, 10) || !/^\d\d-\d\d$/.test(r.day) || !whole(r.remind_days, 365)) throw fail('Fristregel: years, day (MM-TT) und remind_days');
  return { years: r.years, day: r.day, remind_days: r.remind_days, ...(r.met_by ? { met_by: String(r.met_by) } : {}) };
}

/** Sub types of a type: [{ key, label, hidden? }]; a new line without a key gets one from its label. */
function subtypeList(input) {
  const out = [];
  for (const s of [].concat(input || [])) {
    const label = String(s?.label || '').trim().slice(0, 60);
    if (!label) throw fail('Unterart: Bezeichnung angeben');
    let key = String(s.key || '').trim() || slug(label);
    if (!KEY.test(key)) throw fail('Unterart: Kürzel aus Kleinbuchstaben, Ziffern und _');
    if (out.some((x) => x.key === key || x.label.toLowerCase() === label.toLowerCase())) throw fail(`Unterart „${label}“ kommt doppelt vor`);
    out.push({ key, label, ...(s.hidden === true || s.hidden === 'true' ? { hidden: true } : {}) });
  }
  if (out.length > 100) throw fail('Höchstens 100 Unterarten');
  return out;
}

function clean(key, b) {
  if (!KEY.test(key)) throw fail('Kürzel: Kleinbuchstaben, Ziffern und _, höchstens 40 Zeichen');
  const label = String(b.label || '').trim().slice(0, 60);
  if (!label) throw fail('Bezeichnung fehlt');
  const unique = (items, what) => { if (new Set(items.map((x) => x.key)).size !== items.length) throw fail(`${what}: ein Kürzel kommt doppelt vor`); return items; };
  const entry = (x, what) => {
    const k = String(x?.key || '').trim(); const l = String(x?.label || '').trim().slice(0, 60);
    if (!KEY.test(k) || !l) throw fail(`${what}: Kürzel und Bezeichnung angeben`);
    return { key: k, label: l };
  };
  const fields = unique([].concat(b.fields || []).map((f) => {
    const kind = f?.kind || 'text';
    if (!FIELD_KINDS.includes(kind)) throw fail(`Feldart: ${FIELD_KINDS.slice(0, -1).join(', ')} oder ${FIELD_KINDS.at(-1)}`);
    return { ...entry(f, 'Feld'), kind, ...extras(f) };
  }), 'Felder');
  const statuses = unique([].concat(b.statuses || []).map((s) => {
    if (!PHASES.includes(s?.phase)) throw fail('Status: Phase open, in_progress, waiting oder done');
    if (s.key === 'cancelled') throw fail('„cancelled“ gibt es immer, nicht eintragen');
    const after = texts(s.after, 20); const requires = texts(s.requires, 20); const confirm = texts(s.confirm_unless, 20);
    if (requires.some((k) => !fields.some((f) => f.key === k))) throw fail(`Status „${s.label}“: Pflichtfeld gibt es nicht`);
    return { ...entry(s, 'Status'), phase: s.phase, ...(after.length ? { after } : {}), ...(requires.length ? { requires } : {}), ...(confirm.length ? { confirm_unless: confirm } : {}) };
  }), 'Status');
  for (const s of statuses) {
    const unknown = (s.confirm_unless || []).filter((k) => !statuses.some((x) => x.key === k));
    if (unknown.length) throw fail(`Status „${s.label}“, „ohne Grund nur nach“: ${unknown.join(', ')} gibt es nicht`);
  }
  for (const p of PHASES) if (!statuses.some((s) => s.phase === p)) throw fail(`Für die Phase „${PHASE_LABELS[p]}“ fehlt ein Status`);
  return {
    label, icon: ICONS.includes(b.icon) ? b.icon : 'folder', sort: Number.isInteger(Number(b.sort)) ? Number(b.sort) : 0,
    active: b.active === false || b.active === 0 ? 0 : 1, topic_label: String(b.topic_label || '').trim().slice(0, 40),
    fields: JSON.stringify(fields), statuses: JSON.stringify(statuses),
    checklist: JSON.stringify(texts(b.checklist, 30)), documents: JSON.stringify([...new Set(texts(b.documents, 30))]),
    child_type: KEY.test(b.child_type || '') ? b.child_type : '', title_template: String(b.title_template || '').trim().slice(0, 100),
    documents_status: statuses.some((s) => s.key === b.documents_status) ? b.documents_status : '', due_rule: JSON.stringify(dueRule(b.due_rule)),
    grp: GROUPS.includes(b.group) ? b.group : GROUPS.at(-1), subtypes: JSON.stringify(subtypeList(b.subtypes)), extra: JSON.stringify(b.extra || {}),
  };
}

/** Create or change a type; what is not sent stays. A status still used by a case stays, with its phase. */
function save(key, input) {
  const before = get(key);
  // what a type does besides its lists ("extra") is not edited in the settings
  const t = clean(String(key), { ...before, ...input, extra: before?.extra });
  return tx(() => {
    const db = getDb();
    const phases = new Map(JSON.parse(t.statuses).map((s) => [s.key, s.phase]));
    for (const used of db.prepare("SELECT DISTINCT status, phase FROM cases WHERE type = ? AND status <> 'cancelled'").all(key)) {
      if (phases.get(used.status) !== used.phase) throw fail(`Der Status „${used.status}“ wird noch benutzt: nicht entfernen und Phase nicht ändern`, 409);
    }
    const kept = new Set(JSON.parse(t.subtypes).map((s) => s.key));
    for (const used of db.prepare("SELECT DISTINCT subtype FROM cases WHERE type = ? AND subtype <> ''").all(key)) {
      if (!kept.has(used.subtype)) throw fail(`Die Unterart „${before.subtypes.find((s) => s.key === used.subtype)?.label || used.subtype}“ wird noch benutzt: nicht entfernen, nur ausblenden`, 409);
    }
    const cols = Object.keys(t);
    db.prepare(`INSERT INTO case_types (key, ${cols.join(', ')}) VALUES (?, ${cols.map(() => '?').join(', ')}) ON CONFLICT(key) DO UPDATE SET ${cols.map((c) => `${c} = excluded.${c}`).join(', ')}`)
      .run(key, ...cols.map((c) => t[c]));
    return get(key);
  });
}

const need = (key) => { const t = get(key); if (!t) throw fail('Vorgangsart unbekannt', 404); return t; };

/** "Neu anlegen: …" at a case; an existing name is answered with that entry. */
function addSubtype(key, label) {
  const t = need(key); const name = String(label || '').trim().slice(0, 60);
  if (!name) throw fail('Unterart: Bezeichnung angeben');
  const known = t.subtypes.find((s) => s.label.toLowerCase() === name.toLowerCase());
  if (known) return known;
  let sub = slug(name);
  for (let i = 2; t.subtypes.some((s) => s.key === sub); i += 1) sub = `${slug(name)}_${i}`;
  return save(key, { subtypes: [...t.subtypes, { key: sub, label: name }] }).subtypes.at(-1);
}

/** Rename, hide or show, move to a position (0 = first). */
function changeSubtype(key, sub, { label, hidden, position } = {}) {
  const list = need(key).subtypes;
  const i = list.findIndex((s) => s.key === sub);
  if (i < 0) throw fail('Diese Unterart gibt es nicht', 404);
  const [entry] = list.splice(i, 1);
  if (label !== undefined) entry.label = label;
  if (hidden !== undefined) entry.hidden = hidden === true || hidden === 'true';
  list.splice(Number.isInteger(Number(position)) && position !== undefined && position !== '' ? Math.max(0, Number(position)) : i, 0, entry);
  return save(key, { subtypes: list }).subtypes.find((s) => s.key === sub);
}

module.exports = { get, list, save, statusOf, firstOf, addSubtype, changeSubtype, PHASE_LABELS, ICONS, GROUPS };
