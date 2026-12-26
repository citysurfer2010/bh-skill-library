import { randomBytes } from "node:crypto";
import express from "express";
import { shrink } from "./screen-picture.js";

// Memory films: one at a time. The storyboard comes first, then only the media the Beamer is about to show,
// held in memory and never written to disk.
const CAP_BYTES = 60 * 1024 * 1024; const AHEAD = 16; const KEEP_BEHIND = 5; // loaded ahead of what the Beamer shows, within the cap
const MAX_CLIP = 8 * 1024 * 1024; const MAX_MUSIC = 16 * 1024 * 1024;
const WAIT_MS = 25_000; const MEDIA_WAIT_MS = 35_000;
// A paused show: after IDLE_MS the media leave the memory, the storyboard stays and they are loaded again.
const IDLE_MS = 20 * 60_000; const DROP_MS = 3 * 3600_000;

/** Sends a buffer, also in byte ranges as video and audio elements ask for them. */
function sendBytes(req, res, { body, type }) {
  res.set({ "Cache-Control": "no-store", "Accept-Ranges": "bytes" }).type(type);
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.get("range") || "");
  if (!range || (!range[1] && !range[2])) return res.send(body);
  const first = range[1] ? Number(range[1]) : Math.max(0, body.length - Number(range[2]));
  const last = range[1] && range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
  if (first > last) return res.status(416).set("Content-Range", `bytes */${body.length}`).end();
  res.status(206).set("Content-Range", `bytes ${first}-${last}/${body.length}`).send(body.subarray(first, last + 1));
}

export function filmRoutes(r, { reader, writer }, { cap = CAP_BYTES, mediaWait = MEDIA_WAIT_MS, idle = IDLE_MS, drop = DROP_MS, silent = () => false } = {}) {
  // Checked before a body is read.
  const only = (req, res, next) => (writer(req) ? next() : res.status(401).json({ error: "unauthorized" }));
  let film = null;
  const listeners = new Set(); // everyone waiting for a change
  const wake = () => [...listeners].forEach((l) => l());
  const clear = () => { film = null; wake(); };
  const paused = (f) => Date.now() - f.seen > idle;
  function current() {
    if (film && Date.now() - film.seen > drop) film = null;
    else if (film && paused(film) && !film.wanted.size) film.items.clear();
    return film;
  }
  setInterval(current, 60_000).unref();

  /** Calls answer() once, as soon as check() holds or the time is up; nothing if the caller has left. */
  function until(res, check, answer, ms) {
    if (check()) return answer();
    let timer; let finished = false;
    const finish = (send) => { if (finished) return; finished = true; clearTimeout(timer); listeners.delete(listen); if (send) answer(); };
    const listen = () => { if (check()) finish(true); };
    timer = setTimeout(() => finish(true), ms);
    listeners.add(listen);
    res.on("close", () => finish(false));
  }

  const keyOf = (f, raw) => {
    if (raw === "music") return f.data?.music?.src === "film" ? raw : null;
    const k = /^\d{1,3}$/.test(raw) ? Number(raw) : -1;
    return f.data && k >= 0 && k < f.data.media.length ? k : null;
  };
  const held = (f) => [...f.items.values()].reduce((n, i) => n + i.body.length, 0);
  const open = (f, k) => !f.items.has(k) && !f.missing.has(k);

  /** Over the limit: what was already shown goes first, then what lies farthest ahead. */
  function evict(f, keep) {
    const spare = () => [...f.items.keys()].filter((k) => k !== "music" && k !== keep && !f.wanted.has(k)).sort((a, b) => a - b);
    while (held(f) > cap) {
      const list = spare();
      if (!list.length) return;
      f.items.delete(list[0] < f.cursor - KEEP_BEHIND ? list[0] : list[list.length - 1]);
    }
  }

  /** What the server side should load next: first what the Beamer waits for, then the music, then a few ahead. */
  function needed(f) {
    for (const k of f.wanted.keys()) if (open(f, k)) return k;
    // A paused or left film loads nothing by itself, the music included.
    if (!f.data || paused(f)) return null;
    if (f.data.music?.src === "film" && open(f, "music")) return "music";
    if (held(f) > cap - MAX_CLIP) return null;
    for (let k = f.cursor; k < Math.min(f.cursor + AHEAD, f.data.media.length); k++) if (open(f, k)) return k;
    return null;
  }

  // Asked before a film is built: was this show started without music (from the phone)?
  r.get("/screen-film/wish", only, (req, res) => res.json({ silent: !!silent(String(req.query.show || "")) }));

  r.post("/screen-film", only, express.json({ limit: "512kb" }), (req, res) => {
    const { film: data, error } = req.body || {};
    if (!["empty", "unreachable"].includes(error) && !(Array.isArray(data?.media) && Array.isArray(data?.scenes))) return res.status(400).json({ error: "ungueltig" });
    film = { id: randomBytes(9).toString("hex"), data: error ? null : data, error, items: new Map(), missing: new Set(), wanted: new Map(), cursor: 0, seen: Date.now() };
    wake();
    res.json({ id: film.id });
  });

  r.get("/screen/:token/film-wait", (req, res, next) => {
    if (!reader(req.params.token)) return next();
    const after = String(req.query.after || "");
    const fresh = () => { const f = current(); return f && f.id !== after ? f : null; };
    until(res, fresh, () => { const f = fresh(); if (f) f.seen = Date.now(); res.json(!f ? { id: null } : f.error ? { id: f.id, error: f.error } : { id: f.id, film: f.data }); }, WAIT_MS);
  });

  r.get("/screen/:token/film/:film/:k", (req, res, next) => {
    if (!reader(req.params.token)) return next();
    const f = current(); const k = f?.id === req.params.film ? keyOf(f, req.params.k) : null;
    if (k === null) return res.status(404).end();
    f.seen = Date.now();
    if (k !== "music") f.cursor = k;
    if (f.items.has(k)) { wake(); return sendBytes(req, res, f.items.get(k)); }
    if (f.missing.has(k)) return res.status(404).end();
    f.wanted.set(k, (f.wanted.get(k) || 0) + 1);
    let waiting = true;
    const leave = () => { if (!waiting) return; waiting = false; const n = f.wanted.get(k) - 1; if (n > 0) f.wanted.set(k, n); else f.wanted.delete(k); };
    res.on("close", leave);
    until(res, () => film !== f || !open(f, k), () => {
      leave();
      if (f.items.has(k)) return sendBytes(req, res, f.items.get(k));
      res.status(film !== f || f.missing.has(k) ? 404 : 503).end();
    }, mediaWait);
    wake();
  });

  r.get("/screen-film/:film/next", only, (req, res) => {
    const f = current();
    if (!f || f.id !== req.params.film) return res.status(404).json({ done: true });
    const wait = Math.min(Number(req.query.wait) || 0, 25) * 1000;
    until(res, () => film !== f || needed(f) !== null, () => (film === f ? res.json({ k: needed(f), age: Date.now() - f.seen }) : res.status(404).json({ done: true })), wait);
  });

  r.put("/screen-film/:film/:k", only, express.raw({ type: () => true, limit: "24mb" }), async (req, res) => {
    const f = current(); const k = f?.id === req.params.film ? keyOf(f, req.params.k) : null;
    if (k === null) return res.status(404).json({ done: true });
    const gone = () => { f.missing.add(k); wake(); res.status(204).end(); };
    if (req.query.missing) return gone();
    let body = Buffer.isBuffer(req.body) ? req.body : null; let type = "audio/mpeg";
    if (k !== "music" && f.data.media[k].type === "clip") {
      type = "video/mp4";
      if (body?.toString("latin1", 4, 8) !== "ftyp" || body.length > MAX_CLIP) return gone();
    } else if (k !== "music") {
      type = "image/jpeg";
      try { body = await shrink(body); } catch { return gone(); }
    } else if (!body?.length || body.length > MAX_MUSIC) return gone();
    f.items.set(k, { body, type });
    evict(f, k);
    wake();
    res.status(204).end();
  });

  return { clear };
}
