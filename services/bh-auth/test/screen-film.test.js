import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import sharp from "sharp";
import { filmRoutes } from "../routes/screen-film.js";
import { start } from "./helpers.js";

const W = { authorization: "Bearer schreiben" };
const MB = 1024 * 1024;
const clip = (size) => { const b = Buffer.alloc(size, 1); b.write("ftyp", 4, "latin1"); return b; };
const jpeg = () => sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#369" } }).jpeg().toBuffer();
const film = (media, music = { src: "film", bpm: 100 }) => ({ show: "seriesski", title: "Skifahren", scenes: [], media: media.map((type) => ({ type })), music });
const announce = async (base, body) => (await (await fetch(`${base}/screen-film`, { method: "POST", headers: { ...W, "content-type": "application/json" }, body: JSON.stringify(body) })).json()).id;
const put = (base, id, k, body, query = "") => fetch(`${base}/screen-film/${id}/${k}${query}`, { method: "PUT", headers: { ...W, "content-type": "application/octet-stream" }, body });
const raw = async (base, id) => (await fetch(`${base}/screen-film/${id}/next?wait=1`, { headers: W })).json();
const next = async (base, id) => { const { age, ...rest } = await raw(base, id); return rest; };

/** The film routes alone, with a small memory limit and short waiting. */
async function small(options) {
  const app = express();
  const films = filmRoutes(app, { reader: (t) => t === "lesen", writer: (req) => req.get("authorization") === W.authorization }, options);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  return { base: `http://127.0.0.1:${server.address().port}`, films, stop: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

test("Film: nur mit Zugang, Drehbuch per Warten, Medien erst wenn da, Bild verkleinert, Teilabruf", async () => {
  const g = await start();
  try {
    assert.equal((await fetch(`${g.base}/screen-film`, { method: "POST" })).status, 401);
    assert.equal((await fetch(`${g.base}/screen-film/x/next`)).status, 401);
    assert.equal((await fetch(`${g.base}/screen-film/x/0`, { method: "PUT" })).status, 401);
    assert.notEqual((await fetch(`${g.base}/screen/falsch/film-wait`, { redirect: "manual" })).status, 200);
    const waiting = fetch(`${g.base}/screen/lesen/film-wait?after=`);
    const id = await announce(g.base, { film: film(["photo", "clip", "photo"]) });
    const got = await (await waiting).json();
    assert.equal(got.id, id); assert.equal(got.film.media.length, 3);
    assert.deepEqual(await next(g.base, id), { k: "music" });
    await put(g.base, id, "music", Buffer.from("mp3-data"));
    assert.deepEqual(await next(g.base, id), { k: 0 });
    const asked = fetch(`${g.base}/screen/lesen/film/${id}/2`);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(await next(g.base, id), { k: 2 }, "what the Beamer waits for comes first");
    await put(g.base, id, 2, await jpeg());
    const picture = await asked;
    assert.equal(picture.headers.get("content-type"), "image/jpeg");
    const meta = await sharp(Buffer.from(await picture.arrayBuffer())).metadata();
    assert.deepEqual([meta.width, meta.height], [1440, 1080]);
    await put(g.base, id, 1, clip(1000));
    const part = await fetch(`${g.base}/screen/lesen/film/${id}/1`, { headers: { range: "bytes=0-99" } });
    assert.equal(part.status, 206); assert.equal(part.headers.get("content-range"), "bytes 0-99/1000"); assert.equal(part.headers.get("content-type"), "video/mp4");
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/1`, { headers: { range: "bytes=-10" } })).headers.get("content-range"), "bytes 990-999/1000");
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/1`, { headers: { range: "bytes=2000-" } })).status, 416);
    const music = await fetch(`${g.base}/screen/lesen/film/${id}/music`);
    assert.equal(music.headers.get("content-type"), "audio/mpeg"); assert.equal(await music.text(), "mp3-data");
    for (const bad of ["3", "x", "-1"]) assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/${bad}`)).status, 404);
    assert.equal((await fetch(`${g.base}/screen/lesen/film/alt/0`)).status, 404);
  } finally { await g.stop(); }
});

test("Film: fehlende und kaputte Medien sind 404, zu spaet ist 503", async () => {
  const g = await small({ mediaWait: 100 });
  try {
    const id = await announce(g.base, { film: film(["photo", "clip", "photo", "clip"], null) });
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/music`)).status, 404);
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/0`)).status, 503);
    await put(g.base, id, 0, Buffer.from("kein Bild"));
    await put(g.base, id, 1, clip(9 * MB));
    await put(g.base, id, 2, Buffer.alloc(0), "?missing=1");
    for (const k of [0, 1, 2]) assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/${k}`)).status, 404, String(k));
    assert.deepEqual(await next(g.base, id), { k: 3 });
  } finally { await g.stop(); }
});

test("Film: Speichergrenze, nur eine Schau, leer und nicht erreichbar", async () => {
  const g = await small({ cap: 20 * MB, mediaWait: 100 });
  try {
    const id = await announce(g.base, { film: film(Array(30).fill("clip"), null) });
    for (const k of [0, 1]) { assert.deepEqual(await next(g.base, id), { k }); await put(g.base, id, k, clip(7 * MB)); }
    assert.deepEqual(await next(g.base, id), { k: null }, "no room to load ahead");
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/1`)).status, 200);
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/10`)).status, 503); // the film has moved on
    await put(g.base, id, 10, clip(7 * MB));
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/0`)).status, 503, "what was shown goes first and is loaded again on request");
    const after = await announce(g.base, { error: "empty" });
    assert.deepEqual(await (await fetch(`${g.base}/screen/lesen/film-wait?after=${id}`)).json(), { id: after, error: "empty" });
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/1`)).status, 404);
    assert.equal((await put(g.base, id, 1, clip(100))).status, 404);
    assert.equal((await fetch(`${g.base}/screen-film/${id}/next`, { headers: W })).status, 404);
    assert.equal((await fetch(`${g.base}/screen-film`, { method: "POST", headers: { ...W, "content-type": "application/json" }, body: "{}" })).status, 400);
  } finally { await g.stop(); }
});

test("Film: die Bitte des Beamers kommt an, Verlassen und eine neue Schau raeumen auf", async () => {
  const g = await start();
  try {
    const ask = (kind, id) => fetch(`${g.base}/screen/lesen/request`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ kind, id }) });
    for (const kind of ["film", "stop", "back"]) {
      const id = await announce(g.base, { film: film(["photo"], null) });
      assert.equal((await ask(kind, "seriesski")).status, 204);
      assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/0`)).status, 404, kind);
    }
    const queued = await (await fetch(`${g.base}/screen-requests`, { headers: W })).json();
    assert.deepEqual(queued.requests[0], { kind: "film", id: "seriesski" });
    const id = await announce(g.base, { film: film(["photo"], null) });
    await ask("radio", "ndr2");
    assert.deepEqual(await next(g.base, id), { k: 0 }, "changing the station keeps the film");
  } finally { await g.stop(); }
});

test("Film: ohne Zugang wird nichts gelesen, zu grosse progressive Bilder werden uebersprungen", async () => {
  const g = await small({ mediaWait: 100 });
  try {
    const big = Buffer.alloc(1024 * 1024, 32);
    assert.equal((await fetch(`${g.base}/screen-film`, { method: "POST", headers: { "content-type": "application/json" }, body: big })).status, 401, "not 413: the body was never read");
    assert.equal((await fetch(`${g.base}/screen-film/x/0`, { method: "PUT", body: Buffer.alloc(30 * MB) })).status, 401);
    const id = await announce(g.base, { film: film(["photo"], null) });
    await put(g.base, id, 0, await sharp({ create: { width: 6000, height: 4000, channels: 3, background: "#369" } }).jpeg({ progressive: true }).toBuffer());
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/0`)).status, 404);
  } finally { await g.stop(); }
});

test("Film: lange Pause gibt die Medien frei und behaelt das Drehbuch, ohne Bitte nichts im Voraus", async () => {
  const g = await small({ idle: 500, drop: 60_000, mediaWait: 100 });
  try {
    const id = await announce(g.base, { film: film(["clip", "clip"], null) });
    await put(g.base, id, 0, clip(1000));
    const early = await raw(g.base, id);
    assert.equal(early.k, 1); assert.ok(early.age >= 0);
    await new Promise((r) => setTimeout(r, 600));
    assert.equal((await next(g.base, id)).k, null);
    assert.equal((await fetch(`${g.base}/screen/lesen/film/${id}/0`)).status, 503, "gone from memory, asked for again");
    assert.equal((await next(g.base, id)).k, 0);
  } finally { await g.stop(); }
});

test("Film: Stopp von aussen raeumt auf, ein Sender nicht; ohne Musik vom Handy wird erkannt", async () => {
  const g = await start();
  try {
    const update = (body) => fetch(`${g.base}/screen-update`, { method: "POST", headers: { ...W, "content-type": "application/json" }, body: JSON.stringify(body) });
    const wish = async (show) => (await (await fetch(`${g.base}/screen-film/wish?show=${show}`, { headers: W })).json()).silent;
    assert.equal((await fetch(`${g.base}/screen-film/wish?show=x`)).status, 401);
    await update({ mode: "photos", text: "seriesski" });
    assert.equal(await wish("seriesski"), true); assert.equal(await wish("seriessummer"), false);
    await update({ mode: "photos", text: "seriesski", url: "https://radio.example/a" });
    assert.equal(await wish("seriesski"), false);
    for (const [body, status] of [[{ mode: "audio", url: "https://radio.example/a" }, 200], [{ mode: "text", title: "", text: "" }, 404]]) {
      const id = await announce(g.base, { film: film(["photo"], null) });
      await update(body);
      assert.equal((await fetch(`${g.base}/screen-film/${id}/next?wait=0`, { headers: W })).status, status, body.mode);
    }
  } finally { await g.stop(); }
});

test("Film: ein verlassener Film laedt auch die Musik nicht mehr", async () => {
  const g = await small({ idle: 300, drop: 60_000 });
  try {
    const id = await announce(g.base, { film: film(["photo"]) });
    assert.equal((await next(g.base, id)).k, "music");
    await put(g.base, id, "music", Buffer.from("mp3"));
    await new Promise((r) => setTimeout(r, 400));
    for (let i = 0; i < 2; i++) assert.equal((await next(g.base, id)).k, null);
  } finally { await g.stop(); }
});

test("Film: ein passendes Bild ohne Aufnahmedaten geht unveraendert durch, sonst wird es neu geschrieben", async () => {
  const g = await small({ mediaWait: 100 });
  try {
    const picture = (width, exif) => { const img = sharp({ create: { width, height: 1080, channels: 3, background: "#963" } }).jpeg({ quality: 85 }); return (exif ? img.withExif({ IFD0: { Copyright: "Musterdorf" } }) : img).toBuffer(); };
    const id = await announce(g.base, { film: film(["photo", "photo", "photo"], null) });
    const sent = [await picture(1920, false), await picture(1920, true), await picture(2400, false)];
    const got = [];
    for (const [k, body] of sent.entries()) { await put(g.base, id, k, body); got.push(Buffer.from(await (await fetch(`${g.base}/screen/lesen/film/${id}/${k}`)).arrayBuffer())); }
    assert.ok(got[0].equals(sent[0]));
    assert.equal((await sharp(got[1]).metadata()).exif, undefined);
    assert.equal((await sharp(got[2]).metadata()).width, 1920);
  } finally { await g.stop(); }
});
