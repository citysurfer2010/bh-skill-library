'use strict';
/**
 * The people in the photos, as far as films and shows need them; read-only from faces.db (written by bh-faces).
 * A person marked "nicht zeigen" keeps every picture with them out of all films and shows. A person film is an own
 * show with a filter { ids, mode, from, to, last } instead of fixed parts, so it renews itself.
 */
const fs = require('fs');
const path = require('path');

const NEAR_VIDEO_S = 120; const PER_YEAR = 80;

function read(fallback, fn) {
  const file = process.env.BH_FACES_DB || (process.env.BH_FAMILY_DIR && path.join(process.env.BH_FAMILY_DIR, 'faces.db'));
  if (!file || !fs.existsSync(file)) return fallback;
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    return fn(db);
  } catch (e) {
    if (!/no such table/.test(e.message)) throw e; // nobody named yet; any other failure must not show hidden people
    return fallback;
  } finally { db.close(); }
}

const seconds = (taken) => (taken ? Date.parse(`${taken.slice(0, 10).replace(/:/g, '-')}T${taken.slice(11)}Z`) / 1000 : NaN);

/** Whether a sorted list of times has one within two minutes. */
function near(times, t) {
  let lo = 0; let hi = times.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (times[mid] < t - NEAR_VIDEO_S) lo = mid + 1; else hi = mid; }
  return lo < times.length && times[lo] <= t + NEAR_VIDEO_S;
}

const tables = (db) => new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
/** Where a hidden person is: assigned faces, faces being carried over to a new analysis, and faces that got lost on the way. */
const HIDDEN_AT = [['face_person', 'SELECT f.photo FROM face_person x JOIN face f ON f.id = x.face'], ['face_lost', 'SELECT x.photo FROM face_lost x'], ['person_photo', 'SELECT x.photo FROM person_photo x']];
const hiddenSql = (have) => HIDDEN_AT.filter(([t]) => have.has(t)).map(([, from]) => `${from} JOIN person pe ON pe.id = x.person WHERE pe.hidden = 1`).join(' UNION ');

/** Paths that must not be shown: pictures with a hidden person, their copies, and videos taken right around them. */
function hiddenPhotos() {
  return read(new Set(), (db) => {
    const have = tables(db);
    if (!have.has('person')) return new Set();
    const sql = hiddenSql(have);
    const rows = sql ? db.prepare(`SELECT path, taken, size, kind, twin_of FROM photo WHERE path IN (${sql})`).all() : [];
    const out = new Set(sql ? db.prepare(sql).all().map((r) => r.photo) : []);
    if (!out.size) return out;
    // A copy may have taken over: the kept picture and every other copy of it count as well.
    const kept = db.prepare('SELECT path, taken, size, kind FROM photo WHERE path = ?');
    for (const r of [...rows]) { const k = r.twin_of && kept.get(r.twin_of); if (k) { out.add(k.path); rows.push(k); } }
    const copies = db.prepare("SELECT path FROM photo WHERE status = 'duplicate' AND (twin_of = ? OR (twin_of IS NULL AND size = ? AND kind = ?))");
    for (const r of rows) for (const c of copies.all(r.path, r.size, r.kind)) out.add(c.path);
    if (have.has('video')) {
      const times = rows.map((r) => seconds(r.taken)).filter(Number.isFinite).sort((a, b) => a - b);
      for (const v of db.prepare('SELECT path, taken FROM video WHERE taken IS NOT NULL').all()) if (near(times, seconds(v.taken))) out.add(v.path);
    }
    return out;
  });
}

/** Changes whenever something is hidden or shown again, also through another process. */
const hiddenStamp = () => read('', (db) => {
  const have = tables(db);
  const sql = have.has('person') && hiddenSql(have);
  return sql ? db.prepare(`SELECT COUNT(*) n, total(length(photo)) s FROM (${sql})`).get() : '';
});

/** `merged`: old number -> the person it became; `gone`: numbers of deleted persons. */
const changes = () => read({ merged: new Map(), gone: new Set() }, (db) => ({
  merged: new Map(db.prepare('SELECT old, new FROM person_merged').all().map((r) => [r.old, r.new])),
  gone: new Set(db.prepare('SELECT id FROM person_gone').all().map((r) => r.id)),
}));
/** The numbers a saved film means today. */
function current(ids, { merged } = changes()) {
  return [...new Set(ids.map((id) => { let now = id; for (let i = 0; i < 20 && merged.has(now); i++) now = merged.get(now); return now; }))];
}
/** Named persons who may be shown. */
const people = () => read([], (db) => db.prepare('SELECT id, name, birth_year birth FROM person WHERE hidden = 0 ORDER BY name').all());

/** photo -> Map(person -> face box) for the given persons. */
function facesOf(ids) {
  return read(new Map(), (db) => {
    const out = new Map();
    const q = db.prepare('SELECT f.photo, f.box, f.sharpness FROM face_person fp JOIN face f ON f.id = fp.face JOIN person pe ON pe.id = fp.person WHERE fp.person = ? AND pe.hidden = 0');
    for (const id of ids) {
      for (const r of q.all(id)) {
        const [x, y, w, h] = JSON.parse(r.box);
        if (!out.has(r.photo)) out.set(r.photo, new Map());
        out.get(r.photo).set(id, { x, y, w, h, sharpness: r.sharpness });
      }
    }
    return out;
  });
}

const iso = (d) => d.toISOString().slice(0, 10);
/** The time window of a filter today: `last` years roll along. */
function window(filter, today = new Date()) {
  if (!filter.last) return { from: filter.from || '', to: filter.to || '' };
  const from = new Date(today); from.setUTCFullYear(from.getUTCFullYear() - filter.last);
  return { from: iso(from), to: '' };
}

/** Sharp and large faces of the person first; a third of the pictures is kept for those with others on them. */
function best(list, n) {
  if (list.length <= n) return list;
  const value = (p) => p.lead.reduce((s, f) => s + Math.min(Math.sqrt(f.w * f.h), 0.5) * Math.log10(10 + (f.sharpness || 0)), 0);
  const together = list.filter((p) => (p.faces || 0) > p.lead.length).sort((a, b) => value(b) - value(a)).slice(0, Math.round(n / 3));
  const taken = new Set(together);
  // The others spread over the year: each slice of time gives its best.
  const rest = list.filter((p) => !taken.has(p)).sort((a, b) => a.date.localeCompare(b.date));
  const count = Math.min(n - together.length, rest.length);
  const spread = Array.from({ length: count }, (_, i) => rest.slice(Math.floor((i * rest.length) / count), Math.floor(((i + 1) * rest.length) / count)).reduce((a, p) => (value(p) > value(a) ? p : a)));
  return [...together, ...spread];
}

/**
 * The parts of a person film, one per year. `photos` are the pictures that may be shown; `albums` give the date
 * of pictures without one. mode 'all': everyone on the same picture, 'any': at least one of them.
 */
function partsFor(filter, photos, albums, today) {
  const faces = facesOf(filter.ids);
  const { from, to } = window(filter, today);
  const sort = new Map(albums.map((a) => [a.path, `${a.year}-${a.sort.slice(4) === '00' ? '07' : a.sort.slice(4)}-01`]));
  const years = new Map();
  for (const p of photos) {
    const on = faces.get(p.path);
    if (!on || (filter.mode === 'all' && on.size < filter.ids.length)) continue;
    const date = p.day || sort.get(p.album);
    if (!date || (from && date < from) || (to && date > to)) continue;
    const year = date.slice(0, 4);
    if (!years.has(year)) years.set(year, []);
    years.get(year).push({ ...p, date, lead: [...on.values()] });
  }
  return [...years].sort((a, b) => a[0].localeCompare(b[0])).map(([year, list]) => {
    const dates = list.map((p) => p.date).sort();
    return { id: `p${year}`, kind: 'person', label: '', when: '', year, from: dates[0], to: dates[dates.length - 1], photos: best(list, PER_YEAR), total: list.length };
  });
}

module.exports = { hiddenPhotos, hiddenStamp, changes, current, people, partsFor, window, near, seconds };
