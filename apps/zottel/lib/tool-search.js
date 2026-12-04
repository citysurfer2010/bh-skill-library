'use strict';
/** Finds tools by everyday words. Tool names are English, people and models often search in German. */
const WORDS = {
  internet: 'web search', google: 'web search google', recherch: 'web search', nachrichten: 'web search mail gmail', wetter: 'web search', aktuell: 'web search', webseite: 'web fetch', website: 'web fetch', öffnungszeit: 'web search', preis: 'web search',
  mail: 'mail gmail', 'e-mail': 'mail gmail', nachricht: 'mail gmail message', anhang: 'attachment', anhäng: 'attachment', beilage: 'attachment', entwurf: 'draft', entwürf: 'draft',
  schreib: 'send draft create', verfass: 'draft create', schick: 'send', send: 'send', versend: 'send', antwort: 'reply draft send', weiterleit: 'forward', postfach: 'mail gmail',
  termin: 'calendar event events', kalender: 'calendar events', verabredung: 'calendar event', familienkalender: 'familycal', arbeitskalender: 'workcal', kontakt: 'contacts people findAddress', einladen: 'attendees findAddress calendar event', einladung: 'attendees findAddress calendar event', gast: 'attendees findAddress', gäste: 'attendees findAddress', ändern: 'update', verschieben: 'update event', absagen: 'delete event', löschen: 'delete', adresse: 'contacts people', telefonnummer: 'contacts people',
  aufgabe: 'task', datei: 'file drive nas', ordner: 'folder', dokument: 'docs document drive', tabelle: 'sheets', präsentation: 'slides', lies: 'read get text', lesen: 'read get text', les: 'read get text', such: 'search', find: 'search find', zeig: 'list get', anleg: 'create', erstell: 'create', änder: 'update', lösch: 'delete trash', teil: 'share', hochlad: 'upload', herunterlad: 'download',
  bahn: 'bvg departures', bus: 'bvg departures', abfahrt: 'departures', fahrplan: 'bvg departures', stundenplan: 'webuntis', schule: 'webuntis', unterricht: 'webuntis', hausaufgabe: 'webuntis', heizung: 'netatmo', temperatur: 'netatmo', raum: 'rooms', geburtstag: 'birthdays', beamer: 'beamer', fernseh: 'beamer', musik: 'beamer radio play', foto: 'photos',
  konto: 'finance accounts', kontostand: 'finance accounts balance', buchung: 'finance transactions', umsatz: 'finance transactions', ausgabe: 'finance transactions', miete: 'finance housing', wohnung: 'finance housing', nebenkosten: 'finance housing', speicher: 'nas drive', rechnung: 'invoice finance',
};
const STEMS = Object.keys(WORDS).sort((a, b) => b.length - a.length);
const STOP = new Set(['der', 'die', 'das', 'ein', 'eine', 'einen', 'und', 'mit', 'für', 'von', 'mein', 'meine', 'the', 'and', 'for', 'with']);

/** → [{ word, weight }]: what was typed counts more than what it may mean. */
function termsOf(query) {
  const out = new Map();
  const add = (w, weight) => out.set(w, Math.max(out.get(w) || 0, weight));
  for (const w of String(query || '').toLowerCase().normalize('NFC').split(/[^a-z0-9äöüß]+/)) {
    if (w.length < 2 || STOP.has(w)) continue;
    add(w, 1);
    const stem = STEMS.find((s) => w.startsWith(s)) || (w.length > 7 ? STEMS.find((s) => s.length > 3 && w.includes(s)) : null);
    if (stem) for (const t of WORDS[stem].split(' ')) add(t, 0.9);
  }
  return [...out].map(([word, weight]) => ({ word, weight }));
}

const partsOf = (name) => name.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[_.]/);
const same = (a, b) => a === b || (b.length > 3 && a.startsWith(b)) || (a.length > 3 && b.startsWith(a));

function score(tool, terms) {
  const parts = partsOf(tool.name); const text = partsOf(String(tool.description || '').replace(/[^A-Za-z0-9äöüÄÖÜß]+/g, '_'));
  return terms.reduce((sum, { word, weight }) => sum + weight * (parts.some((p) => same(p, word)) ? 3 : text.some((t) => same(t, word)) ? 1 : 0), 0);
}

function search(tools, query, limit) {
  const terms = termsOf(query);
  return tools.map((t) => ({ t, s: score(t, terms) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, limit);
}

module.exports = { search, termsOf };
