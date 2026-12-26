import { randomBytes, timingSafeEqual } from "node:crypto";
import express, { Router } from "express";
import { esc } from "../lib/views.js";
import { screenJpeg } from "../lib/screen-image.js";
import { photoRoutes } from "./screen-photos.js";
import { filmRoutes } from "./screen-film.js";
import { screenStore } from "../lib/screen-store.js";

const same = (a, b) => { const x = Buffer.from(String(a)); const y = Buffer.from(String(b)); return b !== "" && x.length === y.length && timingSafeEqual(x, y); };

// Display for the Beamer: it cannot log in, the link itself is the secret.
export function screenRoutes({ config, db }) {
  const r = Router();
  const store = screenStore(db, config.dataDir);
  const load = store.load;
  const loadMenu = store.loadMenu;
  const requests = [];
  const requestWaiters = new Set();
  const waiters = new Set();
  let version = String(Date.now());
  const changed = () => { version = String(Number(version) + 1); [...waiters].forEach((w) => w()); };
  const clip = (v, n) => String(v ?? "").slice(0, n);
  const sdp = (v) => (typeof v === "string" && v.startsWith("v=0") && v.length <= 24000 ? v : null);
  const httpsUrl = (u) => { try { const p = new URL(String(u)); return p.protocol === "https:" && !/[\s"'<>\\]/.test(p.href) ? p.href : null; } catch { return null; } };

  r.get("/screen/:token", (req, res, next) => {
    if (!same(req.params.token, config.screenRead)) return next();
    const c = load();
    res.type("html").send(`<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>BH Platform</title><link rel="stylesheet" href="/screen.css"></head><body><main><h1 id="t">${esc(c.title)}</h1><p id="s">${esc(c.text)}</p></main><script src="/screen.js"></script></body></html>`);
  });
  // The Beamer asks with ?since=<state>: the answer comes at once on a change, after 25 s at the latest.
  r.get("/screen/:token/content", (req, res, next) => {
    if (!same(req.params.token, config.screenRead)) return next();
    if (req.query.since === undefined) return res.json(load());
    const send = () => res.json({ ...load(), menu: loadMenu(), v: version });
    if (req.query.since !== version) return send();
    let finished = false;
    const finish = (reply) => { if (finished) return; finished = true; clearTimeout(timer); waiters.delete(done); if (reply) send(); };
    const done = () => finish(true);
    const timer = setTimeout(done, 25_000);
    waiters.add(done);
    res.on("close", () => finish(false));
  });
  r.get("/screen/:token/image.jpg", async (req, res, next) => {
    if (!same(req.params.token, config.screenRead)) return next();
    res.set("Cache-Control", "no-store").type("image/jpeg").send(await screenJpeg(load()));
  });
  // The Beamer answers as plain text: a JSON POST from the TV app would fail the preflight request.
  r.post("/screen/:token/answer", express.text({ type: "*/*", limit: "32kb" }), (req, res, next) => {
    if (!same(req.params.token, config.screenRead)) return next();
    let body; try { body = JSON.parse(req.body); } catch { return res.status(400).json({ error: "unlesbar" }); }
    const answer = sdp(body?.sdp); const c = load();
    if (!answer || c.mode !== "share" || body?.session !== c.session) return res.status(409).json({ error: "Sitzung passt nicht" });
    store.setAnswer(answer);
    res.status(204).end();
  });
  // Separate page for the YouTube player: inside the app it has no origin and refuses to play.
  r.get("/screen/:token/player", (req, res, next) => {
    const v = String(req.query.v || "");
    if (!same(req.params.token, config.screenRead) || !/^[A-Za-z0-9_-]{11}$/.test(v)) return next();
    res.removeHeader("X-Frame-Options");
    res.set({ "Referrer-Policy": "strict-origin-when-cross-origin", "Content-Security-Policy": "default-src 'none'; frame-src https://www.youtube-nocookie.com; script-src 'unsafe-inline'; style-src 'unsafe-inline'" });
    const params = `autoplay=1&controls=0&rel=0&loop=1&playlist=${v}&enablejsapi=1&iv_load_policy=3&origin=${encodeURIComponent(config.publicUrl)}`;
    res.type("html").send(`<!doctype html><meta charset="utf-8"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;background:#000;overflow:hidden}</style><iframe id="y" allow="autoplay; encrypted-media" src="https://www.youtube-nocookie.com/embed/${v}?${params}"></iframe><script>var y=document.getElementById("y");y.onload=function(){y.contentWindow.postMessage('{"event":"listening","id":1,"channel":"widget"}',"*")};addEventListener("message",function(e){if(e.source===parent)y.contentWindow.postMessage(e.data,"*");else parent.postMessage(e.data,"*")});</script>`);
  });
  // Selection with the remote control; the Beamer app fetches and executes it.
  r.post("/screen/:token/request", express.text({ type: "*/*", limit: "2kb" }), (req, res, next) => {
    if (!same(req.params.token, config.screenRead)) return next();
    let body; try { body = JSON.parse(req.body); } catch { return res.status(400).json({ error: "unlesbar" }); }
    if (!["radio", "mood", "back", "radiooff", "stop", "refresh", "temp", "photos", "film"].includes(body?.kind) || !/^[a-z0-9]{1,40}$/.test(String(body?.id))) return res.status(400).json({ error: "ungueltig" });
    if (body.kind === "photos" && body.id !== "next") photos.clear();
    // One show at a time: leaving it, or starting another, frees the film.
    if (["film", "stop", "back"].includes(body.kind) || (body.kind === "photos" && body.id !== "next")) films.clear();
    if (requests.length < 10) requests.push({ kind: body.kind, id: body.id });
    [...requestWaiters].forEach((w) => w());
    res.status(204).end();
  });
  const writer = (req) => { const a = /^Bearer (.+)$/.exec(req.get("authorization") || ""); return a && same(a[1], config.screenWrite); };
  const photos = photoRoutes(r, { reader: (t) => same(t, config.screenRead), writer });
  const films = filmRoutes(r, { reader: (t) => same(t, config.screenRead), writer }, {
    ...config.film,
    // Started from the phone without music: a picture show on the display without a music address.
    silent: (show) => { const c = load(); return c.mode === "photos" && c.text === show && !c.url; },
  });
  // Long polling: the app waits for a selection instead of asking constantly.
  r.get("/screen-requests", (req, res) => {
    if (!writer(req)) return res.status(401).json({ error: "unauthorized" });
    const wait = Math.min(Number(req.query.wait) || 0, 25);
    const reply = () => res.json({ requests: requests.splice(0) });
    if (requests.length || !wait) return reply();
    let finished = false;
    const finish = (send) => { if (finished) return; finished = true; clearTimeout(timer); requestWaiters.delete(done); if (send) reply(); };
    const done = () => finish(true);
    const timer = setTimeout(done, wait * 1000);
    requestWaiters.add(done);
    res.on("close", () => finish(false));
  });
  r.post("/screen-menu", express.json({ limit: "128kb" }), (req, res) => {
    if (!writer(req)) return res.status(401).json({ error: "unauthorized" });
    if (!Array.isArray(req.body?.radio) || !Array.isArray(req.body?.mood)) return res.status(400).json({ error: "ungueltig" });
    store.saveMenu({ radio: req.body.radio, mood: req.body.mood, schedule: req.body.schedule || null, board: req.body.board || null, alerts: req.body.alerts || [], birthdays: req.body.birthdays || [], rooms: req.body.rooms || [], events: req.body.events || [], heating: req.body.heating || null, onThisDay: req.body.onThisDay || null, photoAlbums: req.body.photoAlbums || [], photoShows: req.body.photoShows || [] });
    changed();
    res.status(204).end();
  });
  // What can be started from outside: the picture shows of the last menu.
  r.get("/screen-shows", (req, res) => (writer(req) ? res.json({ shows: loadMenu()?.photoShows || [] }) : res.status(401).json({ error: "unauthorized" })));
  r.get("/screen-answer", (req, res) => {
    const auth = /^Bearer (.+)$/.exec(req.get("authorization") || "");
    if (!auth || !same(auth[1], config.screenWrite)) return res.status(401).json({ error: "unauthorized" });
    const c = load();
    res.json({ answer: c.session && c.session === req.query.session ? c.answer : null });
  });
  r.post("/screen-update", express.json({ limit: "32kb" }), (req, res) => {
    const auth = /^Bearer (.+)$/.exec(req.get("authorization") || "");
    if (!auth || !same(auth[1], config.screenWrite)) return res.status(401).json({ error: "unauthorized" });
    // text: display in the app; url: full-screen web page; audio: radio/music stream the app plays itself.
    // share: the laptop offers its screen, the app answers under /answer (WebRTC without trickle ICE).
    const mode = ["url", "audio", "share", "video", "photos"].includes(req.body?.mode) ? req.body.mode : "text";
    // video: ambience in the embedded player, url is then the optional radio to go with it.
    const video = mode === "video" && /^[A-Za-z0-9_-]{11}$/.test(String(req.body?.video)) ? req.body.video : null;
    if (mode === "video" && !video) return res.status(400).json({ error: "Video ungueltig" });
    // photos: a picture show; text carries its id, the session makes every start a new one, url is the music that goes with it.
    if (mode === "photos" && !/^[a-z0-9]{1,40}$/.test(String(req.body?.text))) return res.status(400).json({ error: "Bilderschau ungueltig" });
    const url = mode === "url" || mode === "audio" || (["video", "photos"].includes(mode) && req.body?.url) ? httpsUrl(req.body?.url) : null;
    if ((mode === "url" || mode === "audio" || (["video", "photos"].includes(mode) && req.body?.url)) && !url) return res.status(400).json({ error: "Nur https-Adressen" });
    const offer = mode === "share" ? sdp(req.body?.offer) : null;
    if (mode === "share" && !offer) return res.status(400).json({ error: "Angebot ungueltig" });
    const previous = load().mode;
    const session = mode === "share" || mode === "photos" ? randomBytes(9).toString("hex") : null;
    // Stopped or replaced from outside: the film leaves the memory. A station chosen beside it does not end it.
    if (mode === "url" || mode === "video" || mode === "share" || (mode === "text" && !req.body?.text && !req.body?.title)) films.clear();
    store.saveContent({ mode, title: clip(req.body?.title, 200), text: clip(req.body?.text, 1000), url, offer, session, answer: null, video, station: clip(req.body?.station, 100) });
    changed();
    res.json({ ok: true, previous, session });
  });
  return r;
}
