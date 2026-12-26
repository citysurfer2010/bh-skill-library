'use strict';
/** Keeps what was seen on a picture and decides its topic, together with the pictures taken around it. */
const { db, idOf, putAuto } = require('./topic-db.js');
const score = require('./topic-score.js');
const rules = require('./topic-rules.js');

const WINDOW_S = 7200;
const COLUMNS = 'p.path, p.taken, p.lat, p.lon, p.kind, v.vec, t.topic, t.set_by setBy';
const FROM = "FROM photo p JOIN topic_view v ON v.path = p.path LEFT JOIN photo_topic t ON t.path = p.path WHERE p.status = 'done' AND v.vec IS NOT NULL";

const exif = (s) => new Date(s * 1000).toISOString().slice(0, 19).replace(/-/g, ':').replace('T', ' ');

function item(row) {
  const faces = score.facesOf(db().prepare('SELECT box, score FROM face WHERE photo = ?').all(row.path).map((f) => ({ box: JSON.parse(f.box), score: f.score })));
  const vec = score.unpack(Buffer.from(row.vec));
  return { ...row, vec, faces, weighted: score.weigh(score.shares(vec), { faces, png: row.kind === 'png', taken: row.taken }) };
}

/** Decides all pictures of a span of time again; `wanted` picks which of the loaded ones get a new topic. */
function decideBetween(from, to, wanted) {
  const near = db().prepare(`SELECT ${COLUMNS} ${FROM} AND p.taken BETWEEN ? AND ?`).all(exif(from - WINDOW_S / 2), exif(to + WINDOW_S / 2)).map(item);
  const examples = near.filter((n) => n.setBy === 'person');
  // Examples count for the whole day, not only for the hour.
  const days = [...new Set(near.map((n) => n.taken.slice(0, 10)))];
  for (const day of days) {
    for (const r of db().prepare(`SELECT ${COLUMNS} ${FROM} AND t.set_by = 'person' AND p.taken >= ? AND p.taken < ?`).all(`${day} 00`, `${day} 99`)) {
      if (!examples.some((e) => e.path === r.path)) examples.push(item(r));
    }
  }
  let count = 0;
  for (const it of near) {
    if (it.setBy === 'person' || !wanted(it)) continue;
    const found = rules.decide(it, { neighbours: near.filter((n) => rules.isNeighbour(it, n)), examples });
    putAuto(it.path, found.topic, found.score);
    count++;
  }
  return count;
}

/** The picture and its neighbours of the same hour. */
function redecide(path) {
  const row = db().prepare(`SELECT ${COLUMNS} ${FROM} AND p.path = ?`).get(path);
  if (!row) return 0;
  const t = rules.seconds(row.taken);
  if (t === null) {
    const it = item(row); const found = rules.decide(it);
    if (it.setBy !== 'person') putAuto(path, found.topic, found.score);
    return 1;
  }
  return decideBetween(t - 3600, t + 3600, (n) => Math.abs(rules.seconds(n.taken) - t) <= 3600);
}

/** All pictures of one day ("YYYY:MM:DD"), after a person has chosen something there. */
function redecideDay(day) {
  const t = rules.seconds(`${day} 00:00:00`);
  return t === null ? 0 : decideBetween(t, t + 86_399, (n) => n.taken.startsWith(day));
}

function saveView(path, vec, thumb) {
  db().prepare('INSERT INTO topic_view(path, id, vec, thumb) VALUES(?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET vec = excluded.vec, thumb = excluded.thumb')
    .run(path, idOf(path), vec, thumb);
}

/** Takes the view of an analysis result, if the worker sent one, and decides. Copies of a picture get none. */
function record(path, result) {
  if (!result?.view?.vec) return false;
  if (db().prepare('SELECT status FROM photo WHERE path = ?').get(path)?.status !== 'done') return false;
  const { vec, preview } = result.view;
  saveView(path, Buffer.from(vec, 'base64'), preview ? Buffer.from(preview, 'base64') : null);
  redecide(path);
  // A new private picture keeps no preview. One that only changes later keeps it, so a choice can be taken back.
  db().prepare("UPDATE topic_view SET thumb = NULL WHERE path = ? AND EXISTS (SELECT 1 FROM photo_topic WHERE path = ? AND topic = 'private' AND set_by = 'auto')").run(path, path);
  return true;
}

/** A picture that cannot be read: after three tries it stays without topic and is not tried again. */
function countFailure(path, final = false) {
  db().prepare('INSERT INTO topic_view(path, id, failed) VALUES(?, ?, ?) ON CONFLICT(path) DO UPDATE SET failed = failed + excluded.failed').run(path, idOf(path), final ? 3 : 1);
}

module.exports = { record, redecide, redecideDay, countFailure };
