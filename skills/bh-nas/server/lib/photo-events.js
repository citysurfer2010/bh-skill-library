'use strict';
/**
 * Finds events in the photo index: photo shootings, ski holidays, summer holidays, other trips, Christmas.
 * Two sources: names of the dated folders, and capture time plus place (EXIF) of every picture. Pure functions, no network.
 */
const crypto = require('crypto');

const KINDS = {
  shooting: { series: 'Familienshootings', one: 'Familienshooting', perPart: 12, music: 'piano' },
  ski: { series: 'Skifahren im Winter', one: 'Skiurlaub', perPart: 15, music: 'apresski' },
  summer: { series: 'Sommerurlaube', one: 'Sommerurlaub', perPart: 15, music: 'chillout' },
  christmas: { series: 'Weihnachten', one: 'Weihnachten', perPart: 10, music: 'christmas' },
  travel: { series: 'Reisen', one: 'Reise', perPart: 10, music: 'relax' },
};
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const AWAY_KM = 60; const MIN_DAYS = 3; const MAX_GAP_DAYS = 2; const MIN_PHOTOS = 20; const MIN_CHRISTMAS = 8;
const SKI_ALTITUDE = 900; const HOLIDAY_DAYS = 5; const SKI_PHOTOS = 3; const SKI_DAYS = 2; const TOUR_KM = 150; const DAY = 86_400_000;

const km = (a, b) => {
  const r = Math.PI / 180; const x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r); const y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6371;
};
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const dayOf = (taken) => String(taken).slice(0, 10).replace(/:/g, '-');
const dayNo = (day) => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY);
const monthLabel = (day) => `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`;
const idOf = (key) => `s${crypto.createHash('sha256').update(key).digest('hex').slice(0, 12)}`;

function group(list, key) { const m = new Map(); for (const x of list) { const k = key(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); } return m; }

/** Home is where pictures were taken on most days of a year; it may move over the years. */
function homes(days) {
  const out = new Map();
  for (const [year, list] of group(days, (d) => d.day.slice(0, 4))) {
    const cells = [...group(list, (d) => `${d.lat.toFixed(1)},${d.lon.toFixed(1)}`).values()].sort((a, b) => b.length - a.length);
    out.set(year, { lat: median(cells[0].map((d) => d.lat)), lon: median(cells[0].map((d) => d.lon)), days: cells[0].length });
  }
  // A year with only a few located days says nothing about home: take the closest well-documented year.
  const solid = [...out].filter(([, h]) => h.days >= 20);
  if (solid.length) for (const [year, h] of out) if (h.days < 20) out.set(year, solid.sort((a, b) => Math.abs(a[0] - year) - Math.abs(b[0] - year))[0][1]);
  return out;
}

function locatedDays(photos) {
  return [...group(photos.filter((p) => p.lat != null), (p) => p.day)].map(([day, list]) => ({
    day, lat: median(list.map((p) => p.lat)), lon: median(list.map((p) => p.lon)), alts: list.map((p) => p.alt).filter((a) => a != null),
  })).sort((a, b) => a.day.localeCompare(b.day));
}

/** length: days of the trip; high: its located pictures above the ski altitude. A long weekend is no summer holiday. */
function tripKind(first, length, alts, high) {
  const month = Number(first.slice(5, 7));
  const upper = alts.length ? [...alts].sort((a, b) => a - b)[Math.floor(alts.length * 0.75)] : 0;
  // A ski week shows few pictures from the slope and many from the valley: several of them on different days are enough.
  const slope = length >= HOLIDAY_DAYS && high.length >= SKI_PHOTOS && new Set(high.map((p) => p.day)).size >= SKI_DAYS;
  if ([12, 1, 2, 3, 4].includes(month) && (upper >= SKI_ALTITUDE || slope)) return 'ski';
  return month >= 6 && month <= 9 && length >= HOLIDAY_DAYS ? 'summer' : 'travel';
}

const biggest = (photos, digits) => [...group(photos, (p) => `${p.lat.toFixed(digits)},${p.lon.toFixed(digits)}`).values()].sort((a, b) => b.length - a.length)[0];
/** Where most pictures were taken: first the region (about 100 km), then the spot in it. One long day on the way does not name the holiday. */
function mainSpot(photos) {
  const top = biggest(biggest(photos.filter((p) => p.lat != null), 0), 1);
  return { lat: median(top.map((p) => p.lat)), lon: median(top.map((p) => p.lon)) };
}

/** Runs of days far from home. A day at home ends the trip, a few days without pictures do not. */
function trips(photos) {
  const days = locatedDays(photos);
  if (!days.length) return [];
  const home = homes(days); const byDay = group(photos, (p) => p.day); const runs = []; let run = null;
  for (const d of days) {
    if (km(d, home.get(d.day.slice(0, 4))) < AWAY_KM) { run = null; continue; }
    if (run && dayNo(d.day) - dayNo(run[run.length - 1].day) <= MAX_GAP_DAYS + 1) run.push(d); else { run = [d]; runs.push(run); }
  }
  return runs.map((r) => {
    const from = r[0].day; const to = r[r.length - 1].day; const list = [];
    for (let n = dayNo(from); n <= dayNo(to); n++) list.push(...(byDay.get(new Date(n * DAY).toISOString().slice(0, 10)) || []));
    const high = list.filter((p) => p.lat != null && p.alt >= SKI_ALTITUDE); const kind = tripKind(from, dayNo(to) - dayNo(from) + 1, r.flatMap((d) => d.alts), high);
    const spot = mainSpot(kind === 'ski' && high.length ? high : list); // a ski holiday is named after the mountain
    return { kind, from, to, spot, tour: r.some((d) => km(d, spot) > TOUR_KM), photos: list };
  }).filter((t) => dayNo(t.to) - dayNo(t.from) + 1 >= MIN_DAYS && t.photos.length >= MIN_PHOTOS);
}

// Old albums often carry only the destination. Countries, seas and big cities abroad; the home country says nothing.
const COUNTRIES = (() => {
  const out = ['Ostsee', 'Nordsee', 'Mittelmeer', 'Amsterdam', 'Athen', 'Barcelona', 'Budapest', 'Istanbul', 'Kopenhagen', 'Lissabon', 'London', 'Madrid', 'New York', 'Oslo', 'Paris', 'Prag', 'Rom', 'Stockholm', 'Warschau', 'Wien'];
  // Also as the countries are called in other languages, people often write it that way.
  for (const names of ['de', 'en', 'es', 'fr', 'it', 'nb'].map((l) => new Intl.DisplayNames([l], { type: 'region', fallback: 'none' }))) {
    for (let a = 65; a < 91; a++) for (let b = 65; b < 91; b++) { const code = String.fromCharCode(a, b); const n = code !== 'DE' && names.of(code); if (n && n.length > 3 && n !== code) out.push(n); }
  }
  return out;
})();
const DESTINATION = new RegExp(`(?<![\\p{L}])(${COUNTRIES.map((n) => n.replace(/[^\p{L} ]/gu, '.')).join('|')})(?![\\p{L}])`, 'iu');
const destination = (name) => (/(?<!\p{L})aus (?!\d)/iu.test(name) ? '' : (DESTINATION.exec(name) || [''])[0].toLowerCase()); // "guests from Norway" is no trip

function folderKind(name) {
  if (/shooting/i.test(name)) return 'shooting';
  if (/weihnacht/i.test(name)) return 'christmas';
  if (/ski(fahren|urlaub|reise)|winterurlaub/i.test(name)) return 'ski';
  if (!/urlaub|reise(?!nd)|trip|ferien/i.test(name) && !destination(name)) return null;
  return /^\d{4}[-_ ]?0[6-9]/.test(name) ? 'summer' : 'travel';
}

function folders(albums, photosOf) {
  const out = [];
  for (const a of albums) {
    const kind = folderKind(a.name); const photos = kind ? photosOf(a.path) : [];
    if (!photos.length || (kind === 'travel' || kind === 'summer') && photos.length < MIN_PHOTOS) continue;
    const from = `${a.year}-${a.sort.slice(4) === '00' ? '01' : a.sort.slice(4)}-01`;
    out.push({ kind, from, to: from, folder: a.name, title: kind === 'travel' || kind === 'summer' ? a.label.replace(/^\d{1,3}\s+/, '') : '', place: destination(a.name), photos, monthKnown: a.sort.slice(4) !== '00' });
  }
  return out;
}

function christmas(photos) {
  return [...group(photos.filter((p) => /-12-2[456]$/.test(p.day)), (p) => p.day.slice(0, 4))].filter(([, l]) => l.length >= MIN_CHRISTMAS)
    .map(([year, list]) => ({ kind: 'christmas', from: `${year}-12-24`, to: `${year}-12-26`, photos: list }));
}

/** All events, oldest first. placeName(spot, tour) may add a readable place. */
function detect({ photos, albums, placeName = () => '' }) {
  const byAlbum = group(photos, (p) => p.album);
  const all = [...trips(photos.filter((p) => p.day)), ...christmas(photos.filter((p) => p.day))]; const merged = [];
  for (const f of folders(albums, (p) => byAlbum.get(p) || [])) {
    // The same holiday from folder and phone is one event.
    const same = [...all, ...merged].find((e) => e.kind === f.kind && (!e.folder || !f.title || (f.place && e.place === f.place)) && (f.kind === 'christmas' ? e.from.slice(0, 4) === f.from.slice(0, 4) : e.from.slice(0, 7) === f.from.slice(0, 7)));
    if (same) { const have = new Set(same.photos.map((p) => p.path)); same.photos.push(...f.photos.filter((p) => !have.has(p.path))); } else merged.push(f);
  }
  return [...all, ...merged].map((e) => {
    const k = KINDS[e.kind]; const place = e.spot ? placeName(e.spot, e.tour) : ''; const year = e.from.slice(0, 4);
    const label = e.kind === 'travel' ? (e.title || place || 'Reise') : e.kind === 'summer' && e.title ? e.title : `${k.one} ${year}`;
    // The year is not repeated when the title already names it.
    const when = e.kind === 'christmas' ? 'Dezember' : e.folder && !e.monthKnown ? (label.includes(year) ? '' : year) : label.includes(year) ? monthLabel(e.from).split(' ')[0] : monthLabel(e.from);
    return { id: idOf(`${e.kind}:${e.folder || e.from}`), kind: e.kind, label, when: place && label !== place ? `${place} · ${when}` : when, year, from: e.from, to: e.to, photos: e.photos, music: k.music };
  }).sort((a, b) => a.from.localeCompare(b.from) || a.label.localeCompare(b.label, 'de'));
}

const TRAVEL = new Set(['ski', 'summer', 'travel']);
/** n pictures spread over the event: people first; on trips every third one shows the place itself. */
function choose(event, n) {
  const list = event.photos.filter((p) => p.shown !== false).sort((a, b) => String(a.taken || '').localeCompare(String(b.taken || '')) || a.path.localeCompare(b.path));
  if (list.length <= n) return list;
  const score = (p, place) => (place ? (p.faces ? 0 : 10) : Math.min(p.faces || 0, 4) * 3) + Math.min((p.pixels || 0) / 4e6, 2);
  return Array.from({ length: n }, (_, i) => {
    const part = list.slice(Math.floor((i * list.length) / n), Math.floor(((i + 1) * list.length) / n));
    const place = TRAVEL.has(event.kind) && i % 3 === 2;
    return part.reduce((best, p) => (score(p, place) > score(best, place) ? p : best));
  });
}

module.exports = { KINDS, detect, choose, trips, homes, folderKind, km, dayOf, idOf, locatedDays };
