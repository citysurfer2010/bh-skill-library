'use strict';
/** Google Tasks (Aufgaben in Google Kalender und der Tasks-App). The API keeps only the date of "due", no time. */
const gapi = require('./gapi.js');

const BASE = 'https://tasks.googleapis.com/tasks/v1';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const listId = (id) => encodeURIComponent(id || '@default');
const due = (d) => (d ? `${d}T00:00:00.000Z` : undefined);
const dateOf = (iso) => (iso ? String(iso).slice(0, 10) : null);
const ddmmyyyy = (d) => (d ? d.split('-').reverse().join('.') : '');
const plain = (t) => ({ id: t.id, title: t.title || '', notes: t.notes || '', due: dateOf(t.due), done: t.status === 'completed', link: t.webViewLink || null });
const line = (t) => `- ${t.title}${t.due ? ` (fällig ${ddmmyyyy(t.due)})` : ''}${t.done ? ' [erledigt]' : ''}${t.notes ? `: ${t.notes.slice(0, 200)}` : ''} [ID ${t.id}]`;

/** Checks the date and returns an error text or null. */
const badDue = (d) => (d && !DATE.test(d) ? 'due als YYYY-MM-DD angeben (Google Tasks speichert nur das Datum, keine Uhrzeit; für eine Uhrzeit einen Termin mit Erinnerung anlegen).' : null);

async function call(name, method, path, body) {
  const r = await gapi.gapiJSON(method, `${BASE}${path}`, body);
  if (r.status >= 200 && r.status < 300) return { data: r.data };
  if (r.status === 403 && /insufficient|scope/i.test(JSON.stringify(r.data))) return { error: gapi.err(`${name}: Google-Aufgaben sind für dieses Konto nicht freigegeben. Bitte unter „Mein Profil“ Google neu verbinden.`) };
  if (r.status === 403 && /has not been used|is disabled|SERVICE_DISABLED/i.test(JSON.stringify(r.data))) return { error: gapi.err(`${name}: Google-Aufgaben sind im Google-Projekt der Plattform noch nicht eingeschaltet (Tasks API). Das macht der Admin in der Google Cloud Console; bis dahin Erinnerungen als Termin mit Erinnerung anlegen.`) };
  return { error: gapi.apiErr(name, r.status, r.data) };
}

module.exports = { BASE, DATE, listId, due, plain, line, badDue, call, ddmmyyyy };
