'use strict';
/** Brings one video into the worker: only the needed stretch of a big file when the Synology can do byte ranges. */
const { openFile, readRange } = require('./dsm.js');
const { findMoov, parseMoov, spanFor } = require('./mp4-meta.js');

const PARTIAL_FROM = 60 * 1024 * 1024; const MAX_BYTES = 400 * 1024 * 1024;
const HEAD_BYTES = 64 * 1024; const WINDOW_S = 20;

async function partial(video, job, worker, signal) {
  const read = (start, length) => readRange(video.path, start, length, { signal });
  const moov = await findMoov(read, video.size);
  const meta = moov && parseMoov(moov.data);
  if (!meta || meta.duration <= WINDOW_S) return null;
  const from = Math.min(meta.duration * 0.35, meta.duration - WINDOW_S);
  const span = spanFor(meta.tracks, from, from + WINDOW_S);
  if (!span || span[1] - span[0] > MAX_BYTES) return null;
  const head = await read(0, HEAD_BYTES);
  if (!head) return null;
  await worker.put(job, 0, video.size, head, signal);
  await worker.put(job, moov.offset, video.size, moov.data, signal);
  const { stream, ranged } = await openFile(video.path, { range: [span[0], span[1] - 1], signal });
  if (!ranged) { stream.destroy(); return null; }
  await worker.put(job, span[0], video.size, stream, signal, span[1] - span[0]);
  return { from: Math.round(from * 10) / 10, to: Math.round((from + WINDOW_S) * 10) / 10 };
}

/** Returns the stretch the worker should look at ({} for the whole file), or null if the file is too big. */
async function send(video, job, worker, signal) {
  if (video.size > PARTIAL_FROM) {
    const window = await partial(video, job, worker, signal);
    if (window) return window;
  }
  if (video.size > MAX_BYTES) return null;
  const { stream } = await openFile(video.path, { signal });
  await worker.put(job, 0, video.size, stream, signal, video.size);
  return {};
}

module.exports = { send, PARTIAL_FROM, MAX_BYTES };
