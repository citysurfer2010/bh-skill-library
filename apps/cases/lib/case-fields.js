'use strict';
/** Input of a case → validated columns. Only what was sent is returned. */
const { fail } = require('./errors');
const { isDay } = require('./dates');
const people = require('./people');

const PRIORITIES = { low: 'Niedrig', normal: 'Normal', high: 'Hoch', urgent: 'Dringend' };
const ASSIGNEES = { me: 'Ich', zottel: 'Zottel', agent: 'Entwicklungs-Agent', person: 'Person', external: 'Extern' };
const TEXT = { title: 200, description: 8000, waiting_for: 300, next_step: 500, topic: 60 };

/** assignee_kind + assignee_ref / assignee_label. "me" is the person asking; a known person is stored with their address. */
function assignee(input, actor) {
  const kind = String(input.assignee_kind || '');
  if (!ASSIGNEES[kind]) throw fail('Wer ist dran: me, zottel, agent, person oder external');
  if (kind === 'me') return { assignee_kind: kind, assignee_ref: actor.email, assignee_label: '' };
  if (kind === 'zottel' || kind === 'agent') return { assignee_kind: kind, assignee_ref: '', assignee_label: '' };
  const label = String(input.assignee_label || '').trim().slice(0, 100);
  const ref = kind === 'person' ? String(input.assignee_ref || '').trim().toLowerCase() : '';
  if (ref && !people.get(ref)) throw fail('Diese Person kennt die App nicht');
  if (!ref && !label) throw fail('Bitte den Namen angeben');
  return { assignee_kind: kind, assignee_ref: ref, assignee_label: ref ? people.get(ref).name : label };
}

/** Amounts are whole cents; empty removes. */
function cents(f, raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || Math.abs(n) > 1e11) throw fail(`${f.label}: Betrag in ganzen Cent`);
  return n;
}
/** A contact of the app "Kontakte" by its exact number, with the name for display. */
function contact(f, raw) {
  const v = typeof raw === 'string' ? { ref: raw } : raw || {};
  const ref = String(v.ref || '').trim();
  if (!ref) return null;
  if (!/^C\d{6}$/.test(ref)) throw fail(`${f.label}: Kontaktnummer wie C000001`);
  return { ref, label: String(v.label || ref).trim().slice(0, 200) };
}

function custom(type, given, current) {
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw fail('Felder: Objekt erwartet');
  const out = { ...current };
  for (const [key, raw] of Object.entries(given)) {
    const f = type.fields.find((x) => x.key === key);
    if (!f) throw fail(`Das Feld „${key}“ gibt es bei „${type.label}“ nicht`);
    if (f.kind === 'sum') throw fail(`${f.label} wird berechnet`);
    if (f.kind === 'money' || f.kind === 'contact') {
      const value = f.kind === 'money' ? cents(f, raw) : contact(f, raw);
      if (value === null) delete out[key]; else out[key] = value;
      continue;
    }
    let v = String(raw ?? '').trim().slice(0, 300);
    if (v && f.kind === 'choice' && !f.options.includes(v)) throw fail(`${f.label}: ${f.options.join(' oder ')}`);
    if (v && f.kind === 'date' && !isDay(v)) throw fail(`${f.label}: Datum als JJJJ-MM-TT`);
    if (v && f.kind === 'year' && !/^(19|20)\d\d$/.test(v)) throw fail(`${f.label}: Jahr vierstellig`);
    if (f.kind === 'number') { v = v.replace(',', '.'); if (v && !Number.isFinite(Number(v))) throw fail(`${f.label}: Zahl angeben`); }
    if (v) out[key] = v; else delete out[key];
  }
  return out;
}

function fields(input, type, actor, current = {}) {
  const out = {};
  for (const [k, max] of Object.entries(TEXT)) if (input[k] !== undefined) out[k] = String(input[k] ?? '').trim().slice(0, max);
  if (out.title === '') throw fail('Titel fehlt');
  if (input.priority !== undefined) { if (!PRIORITIES[input.priority]) throw fail('Priorität: low, normal, high oder urgent'); out.priority = input.priority; }
  for (const k of ['due_on', 'remind_on']) if (input[k] !== undefined) {
    const v = input[k] || null;
    if (v && !isDay(v)) throw fail('Datum als JJJJ-MM-TT');
    out[k] = v;
  }
  if (input.private !== undefined) out.private = input.private === true || input.private === 1 || input.private === 'true' ? 1 : 0;
  if (input.assignee_kind !== undefined) Object.assign(out, assignee(input, actor));
  if (input.subtype !== undefined) out.subtype = String(input.subtype || '');
  if (input.fields !== undefined) out.fields = JSON.stringify(custom(type, input.fields, current));
  return out;
}

/** A newly chosen sub type must exist at the type and must not be hidden. */
function checkSubtype(type, key) {
  if (!key) return;
  const s = type.subtypes.find((x) => x.key === key);
  if (!s) throw fail('Diese Unterart gibt es bei der Vorgangsart nicht');
  if (s.hidden) throw fail(`Die Unterart „${s.label}“ ist ausgeblendet`);
}

/** Some values raise the priority (extra.priority_when), never against a higher one. */
function raised(type, values, current) {
  const r = type.extra.priority_when;
  return r && r.values.includes(values[r.field]) && ['low', 'normal'].includes(current) ? r.priority : null;
}

module.exports = { fields, checkSubtype, raised, PRIORITIES, ASSIGNEES };
