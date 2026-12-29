'use strict';
/** What the review page and the tools need: numbers, pictures of one view by month, previews, choices with undo. */
const store = require('./store.js');
const pace = require('./topic-pace.js');
const { db } = require('./topic-db.js');
const topics = require('./topic-store.js');
const { syncVideos } = require('./topic-videos.js');
const score = require('./topic-score.js');

const VIEWS = ['work', 'paper', 'unsure', 'private'];
const CHOICES = ['private', 'work', 'paper'];
const PAGE = 120; const PRIVATE_PAGE = 60; // private previews are fetched while looking, so fewer at once
 const MAX_IDS = 2000; const KEPT_UNDO = 50;
const DAY = /^\d{4}-\d\d-\d\d$/; const MONTH = /^(\d{4}-\d\d|unknown)$/;
const MONTH_OF = "COALESCE(replace(substr(p.taken, 1, 7), ':', '-'), 'unknown')";
const DAY_OF = "COALESCE(replace(substr(p.taken, 1, 10), ':', '-'), '')";
const FROM = "FROM photo_topic t JOIN photo p ON p.path = t.path JOIN topic_view v ON v.path = t.path WHERE p.status = 'done'";

const oneOf = (value, list, message) => { if (!list.includes(value)) throw new Error(message); return value; };
const viewOf = (view) => oneOf(view, VIEWS, 'Ansicht: work, paper, unsure oder private');
const ITEM = `v.id, ${DAY_OF} day, substr(p.taken, 12, 5) time, t.set_by setBy, COALESCE(p.face_count, 0) faces`;

/** Private pictures of one month, the likeliest missed work first: without a face, then by how much it looks like work. */
function missedFirst(month, from) {
  const rows = db().prepare(`SELECT ${ITEM}, v.vec ${FROM} AND t.topic = 'private' AND ${MONTH_OF} = ? ORDER BY p.taken DESC, p.path`).all(month);
  const ranked = rows.map(({ vec, ...item }) => ({ item, work: vec ? score.shares(score.unpack(Buffer.from(vec))).work : 0 }));
  ranked.sort((a, b) => (a.item.faces > 0) - (b.item.faces > 0) || b.work - a.work);
  return ranked.slice(from, from + PRIVATE_PAGE).map((r) => r.item);
}

/** Numbers only. */
function status() {
  const d = db();
  const found = { private: 0, work: 0, paper: 0, unsure: 0 }; let byPerson = 0;
  for (const r of d.prepare('SELECT t.topic, t.set_by setBy, COUNT(*) n FROM photo_topic t JOIN photo p ON p.path = t.path WHERE p.status = \'done\' GROUP BY t.topic, t.set_by').all()) {
    found[r.topic] = (found[r.topic] || 0) + r.n;
    if (r.setBy === 'person') byPerson += r.n;
  }
  const n = (sql) => d.prepare(sql).get().n;
  const total = n("SELECT COUNT(*) n FROM photo WHERE status = 'done'");
  const seen = n("SELECT COUNT(*) n FROM photo p JOIN topic_view v ON v.path = p.path WHERE p.status = 'done' AND v.vec IS NOT NULL");
  const unreadable = n("SELECT COUNT(*) n FROM photo p JOIN topic_view v ON v.path = p.path WHERE p.status = 'done' AND v.vec IS NULL AND v.failed >= 3");
  const open = total - seen - unreadable + n("SELECT COUNT(*) n FROM photo WHERE status = 'pending'");
  return { topics: found, byPerson, seen, open, unreadable, nightsLeft: pace.nightsLeft(open), lastRun: Number(store.getMeta('topicAt')) || null, modelMissing: Date.now() < Number(store.getMeta('topicOffUntil') || 0) };
}

/** The pictures of one view: all months with their numbers, and one page of the chosen (else newest) month. */
function list({ view, month, offset = 0 }) {
  const d = db(); viewOf(view);
  const months = d.prepare(`SELECT ${MONTH_OF} month, COUNT(*) count ${FROM} AND t.topic = ? GROUP BY month ORDER BY month = 'unknown', month DESC`).all(view);
  if (month && !MONTH.test(month)) throw new Error('Monat als JJJJ-MM');
  const chosen = months.some((m) => m.month === month) ? month : months[0]?.month;
  const from = Math.max(0, Math.floor(Number(offset)) || 0);
  let items = [];
  if (chosen) items = view === 'private' ? missedFirst(chosen, from) : d.prepare(`SELECT ${ITEM} ${FROM} AND t.topic = ? AND ${MONTH_OF} = ? ORDER BY p.taken DESC, p.path LIMIT ? OFFSET ?`).all(view, chosen, PAGE, from);
  return { view, month: chosen || null, months, items, offset: from, pageSize: view === 'private' ? PRIVATE_PAGE : PAGE };
}

const byId = (id) => db().prepare('SELECT v.path, v.thumb FROM topic_view v WHERE v.id = ?').get(String(id)) || null;

function pathsFor({ ids, day, view }) {
  if (day !== undefined) {
    if (!DAY.test(day)) throw new Error('Tag als JJJJ-MM-TT');
    viewOf(view);
    return db().prepare(`SELECT p.path ${FROM} AND t.topic = ? AND ${DAY_OF} = ?`).all(view, day).map((r) => r.path);
  }
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_IDS) throw new Error('Bitte 1 bis 2000 Bilder wählen oder einen Tag nennen');
  return [...new Set(ids.map(byId).filter(Boolean).map((r) => r.path))];
}

const daysOf = (paths) => new Set(paths.map((p) => db().prepare('SELECT substr(taken, 1, 10) day FROM photo WHERE path = ?').get(p)?.day).filter(Boolean));
/** Decides the touched days again and returns how many other pictures changed with it. */
function follow(paths) {
  const days = [...daysOf(paths)];
  const own = new Set(paths);
  const snapshot = () => new Map(days.flatMap((day) => db().prepare('SELECT t.path, t.topic FROM photo_topic t JOIN photo p ON p.path = t.path WHERE p.taken >= ? AND p.taken < ?').all(`${day} 00`, `${day} 99`)).map((r) => [r.path, r.topic]));
  const before = snapshot();
  for (const day of days) topics.redecideDay(day);
  syncVideos(days);
  return [...snapshot()].filter(([path, topic]) => !own.has(path) && before.get(path) !== topic).length;
}

/** All of a choice and what follows from it in one transaction: faster, and never half done. */
function inOne(fn) {
  const d = db();
  d.exec('BEGIN IMMEDIATE');
  try { const out = fn(d); d.exec('COMMIT'); return out; } catch (e) { d.exec('ROLLBACK'); throw e; }
}

/** A person's choice: by pictures, or a whole day of one view. Similar pictures of that day follow. */
function choose(args) {
  const topic = oneOf(args.topic, CHOICES, 'Art: private, work oder paper');
  return inOne((d) => {
    const row = d.prepare('SELECT path, topic, score, set_by FROM photo_topic WHERE path = ?');
    // What is already so stays untouched, so a second click leaves the way back to the first.
    const before = pathsFor(args).map((p) => row.get(p) || { path: p }).filter((r) => r.topic !== topic || r.set_by !== 'person');
    if (!before.length) return { changed: 0, undo: null };
    const put = d.prepare("INSERT INTO photo_topic(path, topic, score, set_by) VALUES(?, ?, 1, 'person') ON CONFLICT(path) DO UPDATE SET topic = excluded.topic, score = 1, set_by = 'person'");
    const paths = before.map((r) => r.path);
    for (const p of paths) put.run(p, topic);
    const undo = Number(d.prepare('INSERT INTO topic_undo(rows) VALUES(?)').run(JSON.stringify(before)).lastInsertRowid);
    d.prepare('DELETE FROM topic_undo WHERE id <= ?').run(undo - KEPT_UNDO);
    return { changed: paths.length, also: follow(paths), undo };
  });
}

function undo({ undo: id }) {
  return inOne((d) => {
    const found = d.prepare('SELECT rows FROM topic_undo WHERE id = ?').get(Number(id) || 0);
    if (!found) throw new Error('Das lässt sich nicht mehr zurücknehmen');
    const rows = JSON.parse(found.rows);
    for (const r of rows) {
      if (r.topic === undefined) d.prepare('DELETE FROM photo_topic WHERE path = ?').run(r.path);
      else d.prepare('INSERT INTO photo_topic(path, topic, score, set_by) VALUES(?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET topic = excluded.topic, score = excluded.score, set_by = excluded.set_by').run(r.path, r.topic, r.score, r.set_by);
    }
    d.prepare('DELETE FROM topic_undo WHERE id = ?').run(Number(id));
    follow(rows.map((r) => r.path));
    return { restored: rows.length };
  });
}

module.exports = { VIEWS, status, list, byId, choose, undo };
