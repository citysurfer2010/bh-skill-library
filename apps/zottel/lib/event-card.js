'use strict';
/**
 * Event cards are a small form: title, time, place, description and guests can be changed before anything happens.
 * Each tool names its fields differently; the card works with one shape and writes back the tool's own names.
 */
const TZ = 'Europe/Berlin';
const DAY = /^\d{4}-\d{2}-\d{2}$/; const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const MAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/; const MAX_GUESTS = 30;

// time: timed keys, day: all-day keys; endExclusive: Google counts the day after the last one.
const SPECS = {
  google_calendar_createEvent: { kind: 'create', time: ['startDateTime', 'endDateTime'], day: ['startDate', 'endDate'], endExclusive: true, seconds: true },
  google_calendar_updateEvent: { kind: 'update', time: ['startDateTime', 'endDateTime'], seconds: true },
  familycal_new_event: { kind: 'create', time: ['start', 'end'], day: ['date', 'endDate'], family: true },
  familycal_new_update_event: { kind: 'update', time: ['start', 'end'], day: ['date', 'endDate'], family: true },
};
const spec = (tool) => SPECS[tool] || null;
const isEvent = (tool) => !!spec(tool);

const shift = (day, n) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
function local(v) {
  const s = String(v || '');
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) return s.slice(0, 16);
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(s)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
const guestList = (v) => [...new Set(String(v || '').split(/[,;\s]+/).map((g) => g.trim().toLowerCase()).filter(Boolean))];

function calendarName(tool, args) {
  if (spec(tool).family) return 'Familienkalender';
  return !args.calendarId || args.calendarId === 'primary' ? 'Dein Google-Kalender' : `Kalender ${args.calendarId}`;
}

/** → the shape the card shows, or null for other tools. */
// Own reminders (remindMinutes) in words: "zum Beginn", "15 Minuten vorher", "1 Tag vorher".
function remindText(m) {
  const list = (Array.isArray(m) ? m : m === undefined || m === null || m === '' ? [] : [m]).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
  const one = (n) => (n === 0 ? 'zum Beginn' : n % 1440 === 0 ? `${n / 1440} ${n === 1440 ? 'Tag' : 'Tage'} vorher` : n % 60 === 0 ? `${n / 60} ${n === 60 ? 'Stunde' : 'Stunden'} vorher` : `${n} Minuten vorher`);
  return list.map(one).join(', ');
}

function view(card) {
  const s = spec(card.tool); if (!s) return null;
  const a = card.args || {};
  const allDay = !!(s.day && a[s.day[0]]);
  const [k0, k1] = allDay ? s.day : s.time;
  const start = allDay ? a[k0] || '' : local(a[k0]);
  const end = allDay ? (a[k1] ? (s.endExclusive ? shift(a[k1], -1) : a[k1]) : start) : local(a[k1]);
  const guests = Array.isArray(a.attendees) ? a.attendees.join(', ') : '';
  const informs = s.kind === 'create' ? !!guests : s.family || a.sendUpdates === 'all';
  return { kind: s.kind, calendar: calendarName(card.tool, a), allDay, summary: a.summary || '', start, end, location: a.location || '', description: a.description || '', guests, guestsKnown: s.kind === 'create' || Array.isArray(a.attendees), informs, remind: remindText(a.remindMinutes) };
}

/** → a message for the person, or null. */
function problem(tool, args, edits) {
  const v = view({ tool, args }); if (!v || !edits || typeof edits !== 'object') return null;
  if (Object.values(edits).some((x) => typeof x !== 'string' || x.length > 20_000)) return 'Ungültige Angaben';
  const next = { ...v, ...edits };
  if (v.kind === 'create' && !next.summary.trim()) return 'Der Titel fehlt';
  const form = v.allDay ? DAY : STAMP;
  for (const k of ['start', 'end']) if (next[k] && !form.test(next[k])) return v.allDay ? 'Datum als TT.MM.JJJJ angeben' : 'Beginn und Ende mit Datum und Uhrzeit angeben';
  if (v.kind === 'create' && !next.start) return 'Der Beginn fehlt';
  if (next.start && next.end && (v.allDay ? next.end < next.start : next.end <= next.start)) return 'Das Ende liegt vor dem Beginn';
  const guests = guestList(next.guests);
  const bad = guests.find((g) => !MAIL.test(g));
  if (bad) return `Diese Adresse stimmt nicht: ${bad}`;
  return guests.length > MAX_GUESTS ? `Höchstens ${MAX_GUESTS} Gäste` : null;
}

/** Writes changed fields back under the tool's own names; untouched ones stay as they were. */
function compose(tool, args, edits = {}) {
  const s = spec(tool); const v = view({ tool, args }); const out = { ...args };
  const changed = (k) => typeof edits[k] === 'string' && edits[k] !== v[k];
  for (const k of ['summary', 'location', 'description']) if (changed(k)) out[k] = k === 'summary' ? edits[k].trim() : edits[k];
  if (changed('guests')) out.attendees = guestList(edits.guests);
  if (changed('start') || changed('end')) {
    const start = changed('start') ? edits.start : v.start; const end = changed('end') ? edits.end : v.end;
    const [k0, k1] = v.allDay ? s.day : s.time;
    if (start) out[k0] = v.allDay || !s.seconds ? start : `${start}:00`;
    if (end) out[k1] = v.allDay ? (s.endExclusive ? shift(end, 1) : end) : s.seconds ? `${end}:00` : end;
    if (!v.allDay && s.seconds) out.timeZone = TZ;
  }
  return out;
}

const summary = (tool, args) => { const v = view({ tool, args }); return [['Titel', v.summary], ['Kalender', v.calendar], ['Beginn', v.start], ['Ende', v.end], ['Ort', v.location], ['Gäste', v.guests], ['Erinnerung', v.remind], ['Beschreibung', v.description]].filter(([, x]) => x).map(([k, x]) => `${k}: ${x}`).join('\n').slice(0, 4000); };

module.exports = { remindText, isEvent, view, problem, compose, summary };
