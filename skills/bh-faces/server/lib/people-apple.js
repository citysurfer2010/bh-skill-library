'use strict';
/**
 * Optional help from Apple Photos on the owner's Mac (platform/home-link/mac-photos-people.sh): which faces Photos
 * keeps together, with or without a name. The export is one JSON file in the root of a phone library; it holds no
 * picture. A group gets its name once here. Apple is weaker than the admin ('person') and stronger than 'auto'.
 * Everything works without it.
 */
const crypto = require('crypto');
const { db, transaction, changed } = require('./people-db.js');
const store = require('./store.js');
const { sources } = require('./sources.js');
const { download } = require('../../../bh-nas/server/lib/dsm.js');
const { pause } = require('./people-load.js');

const FILE = 'apple-people.json'; const MAX_BYTES = 40 * 1024 * 1024; const EVERY_MS = 12 * 3600_000; const CHUNK = 200;

const stem = (name) => String(name).split('/').pop().replace(/\.[^.]+$/, '').toLowerCase()
  .replace(/_edited$/, '').replace(/_hevc$/, '').replace(/-\d{4,}$/, '').replace(/^img_e(\d)/, 'img_$1'); // icloudpd and Photos suffixes
const stamp = (taken) => Date.parse(`${String(taken).slice(0, 10).replace(/:/g, '-')}T${String(taken).slice(11, 19)}Z`) / 1000;

/** The photos of one source by file name; a copy stands for the kept picture. */
function index(source) {
  const out = new Map();
  for (const p of db().prepare('SELECT path, taken, status, twin_of FROM photo WHERE source = ?').all(source)) {
    const key = stem(p.path);
    if (!out.has(key)) out.set(key, []);
    out.get(key).push(p);
  }
  return out;
}

function photoOf(byName, entry) {
  const at = stamp(entry.taken);
  if (!Number.isFinite(at)) return null;
  const hits = (byName.get(stem(entry.file)) || []).filter((p) => p.taken && Math.abs(stamp(p.taken) - at) <= 2);
  const hit = hits.find((p) => p.status === 'done') || hits.find((p) => p.status === 'duplicate' && p.twin_of);
  return hit ? (hit.status === 'done' ? hit.path : hit.twin_of) : null;
}

/** The face of ours whose box holds the centre Apple names and has a similar size; unambiguous or none. */
function faceAt(path, a) {
  const hits = db().prepare('SELECT id, box FROM face WHERE photo = ?').all(path).map((f) => ({ id: f.id, box: JSON.parse(f.box) })).filter(({ box: [x, y, w, h] }) => {
    const inside = a.x >= x - w * 0.15 && a.x <= x + w * 1.15 && a.y >= y - h * 0.15 && a.y <= y + h * 1.15;
    const ratio = a.w ? w / a.w : 1;
    return inside && ratio > 0.4 && ratio < 2.5;
  });
  return hits.length === 1 ? hits[0].id : null;
}

/** The person of a Photos group: chosen once in BH, or by the name given in Photos (the admin's own naming). */
function personOf(cluster, name) {
  const known = db().prepare('SELECT c.person FROM apple_cluster c JOIN person p ON p.id = c.person WHERE c.cluster = ?').get(cluster);
  if (known) return known.person;
  const clean = String(name || '').trim().slice(0, 40);
  if (!clean || db().prepare('SELECT 1 FROM apple_cluster WHERE cluster = ?').get(cluster)) return null;
  const id = db().prepare('SELECT id, name FROM person').all().find((p) => p.name.toLocaleLowerCase('de') === clean.toLocaleLowerCase('de'))?.id
    ?? Number(db().prepare('INSERT INTO person(name, created_at) VALUES(?, ?)').run(clean, new Date().toISOString()).lastInsertRowid);
  db().prepare('INSERT INTO apple_cluster(cluster, person) VALUES(?, ?)').run(cluster, id);
  return id;
}

function takeFace(face, cluster, name) {
  db().prepare('INSERT OR REPLACE INTO apple_face(face, cluster) VALUES(?, ?)').run(face, cluster);
  const person = personOf(cluster, name);
  if (person) {
    if (db().prepare('SELECT 1 FROM face_reject WHERE face = ? AND person = ?').get(face, person)) return;
    // Already there on this picture by the admin's choice.
    if (db().prepare("SELECT 1 FROM face_person x JOIN face g ON g.id = x.face WHERE x.person = ? AND x.set_by = 'person' AND x.face <> ? AND g.photo = (SELECT photo FROM face WHERE id = ?)").get(person, face, face)) return;
    db().prepare(`INSERT INTO face_person(face, person, set_by) VALUES(?, ?, 'apple')
      ON CONFLICT(face) DO UPDATE SET person = excluded.person, set_by = 'apple', score = NULL WHERE face_person.set_by <> 'person'`).run(face, person);
    db().prepare('UPDATE face_state SET grp = NULL, suggest = NULL, score = NULL WHERE face = ?').run(face);
    return;
  }
  if (db().prepare('SELECT 1 FROM face_person WHERE face = ?').get(face)) return;
  let grp = db().prepare('SELECT grp FROM face_group WHERE apple = ?').get(cluster)?.grp;
  grp ??= Number(db().prepare('INSERT INTO face_group(skipped, apple) VALUES(0, ?)').run(cluster).lastInsertRowid);
  db().prepare('INSERT INTO face_state(face, grp) VALUES(?, ?) ON CONFLICT(face) DO UPDATE SET grp = excluded.grp').run(face, grp);
}

/** { version: 1, faces: [{ file, taken, group, name?, x, y, w }] } for one source. Returns counts only. */
async function apply(data, source) {
  if (data?.version !== 1 || !Array.isArray(data.faces)) throw new Error('Die Datei aus Apple Fotos hat ein unbekanntes Format');
  const byName = index(source);
  let matched = 0;
  for (let at = 0; at < data.faces.length; at += CHUNK) {
    transaction(() => {
      for (const a of data.faces.slice(at, at + CHUNK)) {
        const path = typeof a?.group === 'string' && photoOf(byName, a);
        const face = path && faceAt(path, a);
        if (face) { takeFace(face, a.group.slice(0, 64), a.name); matched++; }
      }
    });
    await pause();
  }
  changed();
  return { appleFaces: matched, appleTotal: data.faces.length };
}

/** Reads the export when it is new; at most twice a day. null if there is nothing to do. */
async function appleStep() {
  if (require('./indexer.js').nasPaused() || Date.now() - Number(store.getMeta('appleAt') || 0) < EVERY_MS) return null;
  store.setMeta('appleAt', Date.now());
  let out = null;
  for (const src of sources().filter((s) => s.layout === 'year-month')) {
    let res;
    try { res = await download(`${src.root}/${FILE}`, MAX_BYTES); } catch (e) { if (typeof e.code !== 'number') throw e; continue; }
    if (res.truncated || res.body[0] !== 0x7B) continue; // no file there
    const hash = crypto.createHash('sha256').update(res.body).digest('hex');
    // Also re-read when pictures were added since, so that they get their group.
    const seen = `${hash}:${db().prepare('SELECT COUNT(*) n FROM face').get().n}`;
    if (store.getMeta(`apple:${src.id}`) === seen) continue;
    out = await apply(JSON.parse(res.body.toString('utf8')), src.id);
    store.setMeta(`apple:${src.id}`, seen);
  }
  return out;
}

module.exports = { apply, appleStep, stem };
