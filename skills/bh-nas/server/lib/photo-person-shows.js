'use strict';
/**
 * Own shows of people: { id, title, people: { ids, mode, from, to, last }, music } in photo-shows.json. The parts
 * (one per year) are worked out anew every time, so new pictures join by themselves. A film that was only started,
 * not saved, is the one "draft" entry; the next start replaces it.
 */
const crypto = require('crypto');
const persons = require('./photo-people.js');
const music = require('./photo-music.js');

const PER_PART = 80; const MAX_SHOWS = 100; const MAX_PEOPLE = 8;
const DATE = /^\d{4}-\d\d-\d\d$/;
const fail = (message) => { throw new Error(message); };

const names = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} und ${list[list.length - 1]}` : list[0] || '');
/** "Name, 2020 bis 2026" from the years the pictures really cover. */
function titleOf(who, parts) {
  const first = parts[0]?.year; const last = parts[parts.length - 1]?.year;
  return [names(who), first && (first === last ? first : `${first} bis ${last}`)].filter(Boolean).join(', ').slice(0, 80);
}

/** The show as photo-shows.js lists and plays it, or null if none of its persons can be shown any more. */
function showOf(saved, photos, albums) {
  const ids = persons.current(saved.people.ids);
  const who = persons.people().filter((p) => ids.includes(p.id));
  if (!who.length || (saved.people.mode === 'all' && who.length < ids.length)) return null;
  const filter = { ...saved.people, ids: who.map((p) => p.id) };
  const parts = persons.partsFor(filter, photos, albums);
  return { id: saved.id, type: 'own', kind: 'own', label: saved.title || titleOf(who.map((p) => p.name), parts), parts, per: PER_PART, music: saved.music, people: filter, draft: !!saved.draft };
}

/** Takes deleted persons, and titles that may name them, out of the saved films. True if something changed. */
function forgetGone(data) {
  if (!data.shows.some((s) => s.people)) return false;
  const known = persons.changes();
  let touched = false;
  data.shows = data.shows.flatMap((s) => {
    if (!s.people) return [s];
    const ids = persons.current(s.people.ids, known);
    if (!ids.some((id) => known.gone.has(id))) return [s];
    touched = true;
    const left = ids.filter((id) => !known.gone.has(id));
    return left.length ? [{ ...s, title: '', people: { ...s.people, ids: left } }] : [];
  });
  return touched;
}

const WHERE = 'Auf der Seite /beamer/people kannst du die Personen ansehen und benennen.';
/**
 * Checks and normalises what was asked for. `people`: names. The answers never list or suggest names, they reach a
 * language model.
 */
function filterOf({ people, mode = 'any', from = '', to = '', last_years: last }) {
  const wanted = (Array.isArray(people) ? people : []).map((n) => String(n).trim().toLocaleLowerCase('de')).filter(Boolean);
  if (!wanted.length) fail(`Bitte nenne die Person. ${WHERE}`);
  const all = persons.people();
  const ids = [...new Set(wanted.map((name) => all.find((p) => p.name.toLocaleLowerCase('de') === name)?.id ?? fail(`Diese Person finde ich nicht. ${WHERE}`)))];
  if (ids.length > MAX_PEOPLE) fail('Bitte 1 bis 8 Personen wählen');
  if (!['any', 'all'].includes(mode)) fail('mode ist "all" (alle zusammen auf dem Bild) oder "any" (mindestens eine)');
  for (const d of [from, to]) if (d && !DATE.test(d)) fail('Daten bitte als JJJJ-MM-TT');
  if (from && to && from > to) fail('Der Zeitraum beginnt nach seinem Ende');
  const years = last === undefined || last === null || last === '' ? 0 : Number(last);
  if (!Number.isInteger(years) || years < 0 || years > 100) fail('last_years ist eine ganze Zahl');
  return { ids, mode, ...(years ? { last: years } : { from: String(from), to: String(to) }) };
}

/** preview: only counts. save: a lasting show. Otherwise the draft, to be started right away. */
function personShow({ title = '', music: theme = 'relax', save: keep = false, preview = false, ...asked }) {
  const shows = require('./photo-shows.js'); // late: photo-shows.js requires this file
  const filter = filterOf(asked);
  if (!music.has(theme)) fail(`Diese Musik gibt es nicht. Möglich: ${music.names().join(', ')}`);
  const { photos, albums } = shows.base();
  const hidden = persons.hiddenPhotos(); // fresher than the cached pictures
  const parts = persons.partsFor(filter, photos.filter((p) => !hidden.has(p.path)), albums);
  const who = persons.people().filter((p) => filter.ids.includes(p.id)).map((p) => p.name);
  const count = parts.reduce((n, p) => n + p.total, 0);
  const suggested = titleOf(who, parts);
  if (preview) return { photos: count, title: suggested };
  if (!count) fail('Für diese Auswahl gibt es keine Fotos');
  const data = shows.own();
  if (keep && data.shows.length >= MAX_SHOWS) fail('Es gibt schon sehr viele eigene Bilderschauen, bitte erst eine löschen');
  const name = String(title).trim().slice(0, 80);
  // An untouched title follows the pictures; a typed one stays.
  const show = { id: `own${crypto.randomBytes(6).toString('hex')}`, title: name === suggested ? '' : name, people: filter, music: theme, ...(keep ? {} : { draft: true }) };
  data.shows = [show, ...data.shows.filter((s) => keep || !s.draft)];
  shows.save(data);
  return { show: show.id, title: name || suggested, photos: count, saved: !!keep };
}

module.exports = { showOf, forgetGone, personShow, filterOf, titleOf };
