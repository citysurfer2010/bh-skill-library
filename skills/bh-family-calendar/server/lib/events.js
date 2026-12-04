'use strict';
/** One-off events from exactly one calendar. Recurring events such as birthdays are deliberately left out. */
const WINDOW_DAYS = 14; const MAX = 6;

const berlin = (iso) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
};

/** Pure, so it stays testable. */
function select(items, now = new Date()) {
  const today = berlin(now).date;
  return (items || [])
    .filter((e) => e.status !== 'cancelled' && !e.recurringEventId && !e.recurrence)
    .map((e) => {
      const at = e.start?.dateTime ? berlin(e.start.dateTime) : { date: e.start?.date, time: null };
      const timed = e.start?.dateTime ? { startAt: Date.parse(e.start.dateTime), endAt: Date.parse(e.end?.dateTime || e.start.dateTime) } : {};
      return { date: at.date < today ? today : at.date, time: at.date < today ? null : at.time, title: String(e.summary || 'Termin').slice(0, 80), ...timed };
    })
    .filter((e) => e.date)
    .slice(0, MAX);
}

async function upcoming(now = new Date(), api = require('../../../bh-google-workspace/server/lib/gapi.js').gapiJSON) {
  const id = process.env.BH_FAMILY_CALENDAR_ID;
  if (!id) throw new Error('Family-Kalender ist nicht eingerichtet');
  const until = new Date(now.getTime() + WINDOW_DAYS * 864e5);
  const q = new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', maxResults: '40', timeMin: now.toISOString(), timeMax: until.toISOString() });
  const r = await api('GET', `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}/events?${q}`);
  if (r.status !== 200) throw new Error(`Google antwortet ${r.status}`);
  return select(r.data.items, now);
}
const DAYS_MAX = 120; const LIST_MAX = 60;
const local = (x) => (x?.dateTime ? require('./change.js').berlinLocal(x.dateTime) : x?.date || null);

/** Pure: events with id, so they can be changed. Series show up as single dates and are marked. */
function list(items, query = '', withSeries = false) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  return (items || []).filter((e) => e.status !== 'cancelled' && (withSeries || !e.recurringEventId))
    .filter((e) => words.every((w) => `${e.summary || ''} ${e.location || ''}`.toLowerCase().includes(w)))
    .slice(0, LIST_MAX)
    .map((e) => ({ id: e.id, title: String(e.summary || 'Termin').slice(0, 120), start: local(e.start), end: e.end?.date ? require('./change.js').lastDay(e.end.date) : local(e.end), allDay: !!e.start?.date, ...(e.location ? { location: e.location } : {}), ...(e.attendees?.length ? { guests: e.attendees.map((a) => a.email) } : {}), ...(e.recurringEventId ? { series: true } : {}) }));
}

async function range({ days = 30, query = '', from, withSeries = false } = {}, now = new Date(), api = require('../../../bh-google-workspace/server/lib/gapi.js').gapiJSON) {
  const id = process.env.BH_FAMILY_CALENDAR_ID;
  if (!id) throw new Error('Family-Kalender ist nicht eingerichtet');
  const start = from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? new Date(`${from}T00:00:00Z`) : now;
  const span = Math.min(Math.max(Number(days) || 30, 1), DAYS_MAX);
  const q = new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', maxResults: '250', timeMin: start.toISOString(), timeMax: new Date(start.getTime() + span * 864e5).toISOString() });
  const r = await api('GET', `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}/events?${q}`);
  if (r.status !== 200) throw new Error(`Google antwortet ${r.status}`);
  return list(r.data.items, query, withSeries === true);
}
module.exports = { select, upcoming, list, range };
