'use strict';
/**
 * What the people page shows: named persons, open questions ("Ist das X?") and the largest unnamed groups.
 * Only numbers and face ids; unnamed faces never carry a name.
 */
const { db, restore } = require('./people-db.js');
const run = require('./people-run.js');
const { expire } = require('./people-undo.js');
const { pause } = require('./people-load.js');

const MIN_SHOWN = 3; // smaller groups are passers-by
const GROUPS = 12; const QUESTIONS = 24; const SAMPLES = 8; const PAGE = 120; const ROWS = 4000;
const month = (taken) => (taken ? `${taken.slice(0, 4)}-${taken.slice(5, 7)}` : '');

const OPEN = `SELECT s.face id, s.grp, s.suggest, s.score, p.taken, f.score * f.sharpness sharp,
    (SELECT 1 FROM face_reject r WHERE r.face = s.face AND r.person = s.suggest) no
  FROM face_state s JOIN face f ON f.id = s.face JOIN photo p ON p.path = f.photo
  LEFT JOIN face_person fp ON fp.face = s.face WHERE fp.face IS NULL AND (s.grp IS NOT NULL OR s.suggest IS NOT NULL)`;

/** Read in pages with a pause after each: tens of thousands of open faces must not hold up the process. */
async function blocks() {
  const groups = new Map(); const singles = [];
  const page = db().prepare(`${OPEN} AND s.face > ? ORDER BY s.face LIMIT ?`);
  for (let after = 0; ;) {
    const rows = page.all(after, ROWS);
    for (const r of rows) {
      if (r.grp === null) { if (r.suggest && !r.no) singles.push({ faces: [r], votes: new Map([[r.suggest, 1]]) }); continue; }
      if (!groups.has(r.grp)) groups.set(r.grp, { group: r.grp, faces: [], votes: new Map() });
      const g = groups.get(r.grp); g.faces.push(r);
      if (r.suggest && !r.no) g.votes.set(r.suggest, (g.votes.get(r.suggest) || 0) + 1);
    }
    await pause();
    if (rows.length < ROWS) break;
    after = rows[rows.length - 1].id;
  }
  return [...groups.values(), ...singles].map((b) => {
    const [person, votes] = [...b.votes].sort((a, c) => c[1] - a[1])[0] || [null, 0];
    // A group is asked about if a good part of it looks like that person.
    return { ...b, person: votes / b.faces.length >= 0.25 ? person : null };
  });
}

function sample(faces, n = SAMPLES) {
  const byDate = [...faces].sort((a, b) => String(a.taken || '').localeCompare(String(b.taken || '')));
  if (byDate.length <= n) return byDate.map((f) => f.id);
  return Array.from({ length: n }, (_, i) => byDate.slice(Math.floor((i * byDate.length) / n), Math.floor(((i + 1) * byDate.length) / n)).reduce((a, f) => (f.sharp > a.sharp ? f : a)).id);
}
const span = (faces) => { const m = faces.map((f) => month(f.taken)).filter(Boolean).sort(); return { from: m[0] || '', to: m[m.length - 1] || '' }; };
const card = (b) => ({ ...(b.group !== undefined ? { group: b.group } : {}), ids: b.group !== undefined ? [] : b.faces.map((f) => f.id), count: b.faces.length, faces: sample(b.faces), ...span(b.faces) });

async function persons() {
  const stats = db().prepare(`SELECT COUNT(DISTINCT f.photo) photos, MIN(p.taken) first, MAX(p.taken) last
    FROM face_person fp JOIN face f ON f.id = fp.face JOIN photo p ON p.path = f.photo WHERE fp.person = ?`);
  const best = db().prepare(`SELECT x.face FROM face_person x JOIN face y ON y.id = x.face WHERE x.person = ?
    ORDER BY x.set_by = 'auto', y.score * y.sharpness * json_extract(y.box, '$[2]') DESC LIMIT 1`);
  const out = [];
  for (const { id, name, birth_year, hidden } of db().prepare('SELECT * FROM person').all()) {
    const { photos, first, last } = stats.get(id);
    out.push({ id, name, birth_year, photos, face: best.get(id)?.face ?? null, hidden: !!hidden, from: month(first), to: month(last) });
    await pause();
  }
  return out.sort((a, b) => b.photos - a.photos || a.name.localeCompare(b.name, 'de'));
}

async function overview() {
  expire(); restore();
  const all = await blocks(); const people = await persons();
  const skipped = new Map(db().prepare('SELECT grp, skipped FROM face_group WHERE skipped > 0').all().map((r) => [r.grp, r.skipped]));
  const bySize = (a, b) => b.faces.length - a.faces.length || (b.group || 0) - (a.group || 0);
  const asked = all.filter((b) => b.person).sort(bySize);
  const unnamed = all.filter((b) => !b.person && b.group !== undefined && b.faces.length >= MIN_SHOWN && !(skipped.has(b.group) && b.faces.length < skipped.get(b.group) * 1.5)).sort(bySize);
  return {
    persons: people,
    questions: people.map((p) => { const own = asked.filter((b) => b.person === p.id); return { person: p.id, open: own.length, items: own.slice(0, QUESTIONS).map(card) }; }).filter((q) => q.open),
    unnamed: unnamed.slice(0, GROUPS).map(card), unnamedOpen: unnamed.length,
    waiting: run.waiting(), faces: db().prepare('SELECT COUNT(*) n FROM face').get().n,
  };
}

/** The faces of one person, the least certain first, so wrong ones are at the top. */
function facesOfPerson({ person, offset = 0 }) {
  const rows = db().prepare(`SELECT fp.face id, fp.set_by setBy, p.taken FROM face_person fp JOIN face f ON f.id = fp.face JOIN photo p ON p.path = f.photo
    WHERE fp.person = ? ORDER BY fp.set_by <> 'auto', fp.score, p.taken LIMIT ? OFFSET ?`).all(Number(person), PAGE, Math.max(0, Number(offset) || 0));
  const total = db().prepare('SELECT COUNT(*) n FROM face_person WHERE person = ?').get(Number(person)).n;
  return { total, pageSize: PAGE, items: rows.map((r) => ({ id: r.id, auto: r.setBy === 'auto', when: month(r.taken) })) };
}

/** The small aligned cut-out of one face, for the page only. */
function crop({ id }) {
  const row = db().prepare('SELECT crop FROM face WHERE id = ?').get(Number(id));
  if (!row?.crop) throw new Error('Dieses Gesicht gibt es nicht');
  return { jpeg: Buffer.from(row.crop).toString('base64') };
}

module.exports = { overview, facesOfPerson, crop };
