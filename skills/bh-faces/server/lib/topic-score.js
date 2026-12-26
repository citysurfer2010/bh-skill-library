'use strict';
/** One picture on its own: compares its CLIP vector with the ready-made word vectors and adds what else is known about it. Pure functions. */
const stored = require('./topic-vectors.json');

const SCALE = 100; // CLIP's logit scale
const CLEAR_FACE = 0.07; // face height relative to the picture: a person who is meant to be in it
const CLEAR_SCORE = 0.85;

/** 512 int16, little endian, as the worker sends and the database keeps them. */
function unpack(bytes) {
  const out = new Float32Array(bytes.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = bytes.readInt16LE(i * 2) / 32767;
  return out;
}
const cosine = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
const classes = stored.classes.map((c) => ({ group: c.group, name: c.name, vec: unpack(Buffer.from(c.vec, 'base64')) }));

/** Share of each group (work, paper, private) judging by the picture alone. */
function shares(vec) {
  const logits = classes.map((c) => cosine(vec, c.vec) * SCALE);
  const top = Math.max(...logits); const out = { work: 0, paper: 0, private: 0 };
  let sum = 0;
  for (let i = 0; i < classes.length; i++) { const v = Math.exp(logits[i] - top); out[classes[i].group] += v; sum += v; }
  for (const k of Object.keys(out)) out[k] /= sum;
  return out;
}

/** { clear: at least one face that is meant to be in the picture, count: of those } from [{ box, score }]. */
function facesOf(list) {
  const clear = list.filter((f) => f.box[3] >= CLEAR_FACE && f.score >= CLEAR_SCORE).length;
  return { clear: clear > 0, count: clear, any: list.length > 0 };
}

/** Weekday and hour from "YYYY:MM:DD HH:MM:SS" (local time of the camera). A weak hint only. */
function workTime(taken) {
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d)/.exec(taken || '');
  if (!m) return 1;
  const day = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).getUTCDay();
  if (day === 0 || day === 6) return 0.8;
  return +m[4] >= 8 && +m[4] < 18 ? 1.2 : 1;
}

/** The shares after faces, file format and time of day. */
function weigh(share, { faces, png, taken }) {
  const out = { ...share };
  if (faces.clear) out.private *= faces.count > 1 ? 20 : 8;
  else if (faces.any) out.private *= 2;
  if (png) out.paper *= 5; // phones save screenshots as PNG, cameras never do
  out.work *= workTime(taken);
  const sum = out.work + out.paper + out.private;
  for (const k of Object.keys(out)) out[k] /= sum;
  return out;
}

module.exports = { unpack, cosine, shares, facesOf, workTime, weigh, vectorsSource: stored.source };
