'use strict';
/** Changing and deleting events of the Family calendar. Series stay untouched; guests are told about every change. */
const { when, guests } = require('./create.js');

const BASE = 'https://www.googleapis.com/calendar/v3/calendars';
const defaultApi = () => require('../../../bh-google-workspace/server/lib/gapi.js').gapiJSON;
const url = (eventId, send) => `${BASE}/${encodeURIComponent(process.env.BH_FAMILY_CALENDAR_ID || '')}/events/${encodeURIComponent(eventId)}${send ? `?sendUpdates=${send}` : ''}`;
const minutes = (s) => Date.parse(`${s}:00Z`);
const stamp = (ms) => new Date(ms).toISOString().slice(0, 16);
const lastDay = (exclusive) => new Date(Date.parse(`${exclusive}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
const berlinLocal = (iso) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
};

async function load(eventId, api) {
  if (!process.env.BH_FAMILY_CALENDAR_ID) throw new Error('Family-Kalender ist nicht eingerichtet');
  if (!eventId) throw new Error('eventId fehlt');
  const r = await api('GET', url(eventId));
  if (r.status === 404 || r.data?.status === 'cancelled') throw new Error('Diesen Termin gibt es nicht mehr');
  if (r.status !== 200) throw new Error(`Google antwortet ${r.status}`);
  if (r.data.recurrence || r.data.recurringEventId) throw new Error('Serientermine lassen sich hier nicht ändern, nur im Kalender selbst');
  return r.data;
}

/** New start without an end keeps the old length. */
function newTime(args, old) {
  if (args.date || args.endDate) return when({ date: args.date || old.start.date, endDate: args.endDate });
  if (!args.start && !args.end) return {};
  const oldStart = old.start?.dateTime ? berlinLocal(old.start.dateTime) : null;
  const oldEnd = old.end?.dateTime ? berlinLocal(old.end.dateTime) : null;
  const start = args.start || oldStart;
  if (!start) throw new Error('Ganztägigen Termin mit date ändern oder Beginn und Ende angeben');
  const end = args.end || (oldStart && oldEnd ? stamp(minutes(start) + minutes(oldEnd) - minutes(oldStart)) : undefined);
  return when({ start, end });
}

function buildChange(args, old) {
  const patch = { ...newTime(args, old) };
  if (args.summary !== undefined) { const t = String(args.summary).trim(); if (!t) throw new Error('Titel fehlt'); patch.summary = t.slice(0, 200); }
  for (const k of ['location', 'description']) if (args[k] !== undefined) patch[k] = String(args[k]);
  if (Array.isArray(args.attendees)) patch.attendees = guests(args.attendees).map((email) => ({ email }));
  if (!Object.keys(patch).length) throw new Error('Keine Änderung angegeben');
  return patch;
}

async function updateEvent(args, api = defaultApi()) {
  const old = await load(args.eventId, api);
  const patch = buildChange(args, old);
  const invited = (patch.attendees || old.attendees || []).map((a) => a.email);
  const r = await api('PATCH', url(args.eventId, invited.length ? 'all' : 'none'), patch);
  if (r.status !== 200) throw new Error(`Google antwortet ${r.status}`);
  return { id: r.data.id, summary: r.data.summary, informed: invited };
}

/** The title must match: the card shows it, so nobody deletes a different event than the one they saw. */
async function deleteEvent({ eventId, summary }, api = defaultApi()) {
  const old = await load(eventId, api);
  if (String(summary || '').trim().toLowerCase() !== String(old.summary || '').trim().toLowerCase()) throw new Error(`Der Termin heißt „${old.summary}“. Mit genau diesem Titel noch einmal aufrufen.`);
  const invited = (old.attendees || []).map((a) => a.email);
  const r = await api('DELETE', url(eventId, invited.length ? 'all' : 'none'));
  if (r.status !== 204 && r.status !== 200) throw new Error(`Google antwortet ${r.status}`);
  return { deleted: old.summary, informed: invited };
}

module.exports = { buildChange, updateEvent, deleteEvent, lastDay, berlinLocal };
