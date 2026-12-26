'use strict';
/** Reads the header of a MOV/MP4 (the moov box) from a few byte ranges: length, capture time, and where each sample lies. */
const MAX_MOOV = 8 * 1024 * 1024;
const MAX_TOP_BOXES = 24;
const MAX_SAMPLES = 500_000;

function* boxes(buf, start = 0, end = buf.length) {
  for (let at = start; at + 8 <= end;) {
    let size = buf.readUInt32BE(at); let head = 8;
    if (size === 1) { size = Number(buf.readBigUInt64BE(at + 8)); head = 16; }
    if (size === 0) size = end - at;
    if (size < head || at + size > end) return;
    yield { type: buf.toString('latin1', at + 4, at + 8), body: at + head, end: at + size };
    at += size;
  }
}
const child = (buf, box, type) => { if (box) for (const b of boxes(buf, box.body, box.end)) if (b.type === type) return b; return null; };

/** read(start, length) -> Buffer or null. Returns { offset, data } of the moov box, or null. */
async function findMoov(read, fileSize = Infinity) {
  for (let at = 0, i = 0; at + 8 <= fileSize && i < MAX_TOP_BOXES; i++) {
    const head = await read(at, 16);
    if (!head || head.length < 8) return null;
    let size = head.readUInt32BE(0);
    if (size === 1 && head.length >= 16) size = Number(head.readBigUInt64BE(8));
    if (size === 0) size = fileSize - at;
    if (size < 8 || !Number.isFinite(size)) return null;
    if (head.toString('latin1', 4, 8) === 'moov') {
      if (size > MAX_MOOV) return null;
      const data = await read(at, size);
      return data && data.length === size ? { offset: at, data } : null;
    }
    at += size;
  }
  return null;
}

/** 'YYYY:MM:DD HH:MM:SS' as the photo index writes it: the local time Apple notes, else the UTC header date. */
function takenOf(buf, mvhd) {
  const local = /(20\d\d|19\d\d)-(\d\d)-(\d\d)T(\d\d:\d\d:\d\d)[+-]\d\d:?\d\d/.exec(buf.toString('latin1'));
  if (local) return `${local[1]}:${local[2]}:${local[3]} ${local[4]}`;
  const seconds = buf[mvhd.body] === 1 ? Number(buf.readBigUInt64BE(mvhd.body + 4)) : buf.readUInt32BE(mvhd.body + 4);
  if (!seconds) return null;
  return new Date((seconds - 2_082_844_800) * 1000).toISOString().slice(0, 19).replace('T', ' ').replace(/-/g, ':');
}

const timeField = (buf, box) => (buf[box.body] === 1 ? { scale: buf.readUInt32BE(box.body + 20), length: Number(buf.readBigUInt64BE(box.body + 24)) } : { scale: buf.readUInt32BE(box.body + 12), length: buf.readUInt32BE(box.body + 16) });

/** Every sample of one track as { at, size, time, sync }. */
function samples(buf, stbl, scale) {
  const table = (type) => child(buf, stbl, type);
  const u32 = (o) => buf.readUInt32BE(o);
  const stsz = table('stsz'); const stsc = table('stsc'); const stts = table('stts'); const stco = table('stco'); const co64 = table('co64'); const stss = table('stss');
  if (!stsz || !stsc || !stts || !(stco || co64)) return [];
  const count = Math.min(u32(stsz.body + 8), MAX_SAMPLES); const fixed = u32(stsz.body + 4);
  const chunks = u32((stco || co64).body + 4);
  const offsetOf = (i) => (stco ? u32(stco.body + 8 + i * 4) : Number(buf.readBigUInt64BE(co64.body + 8 + i * 8)));
  const runs = Array.from({ length: u32(stsc.body + 4) }, (_, i) => ({ first: u32(stsc.body + 8 + i * 12), per: u32(stsc.body + 12 + i * 12) }));
  const out = [];
  for (let c = 0, r = 0; c < chunks && out.length < count; c++) {
    while (r + 1 < runs.length && runs[r + 1].first <= c + 1) r++;
    for (let i = 0, at = offsetOf(c); i < runs[r].per && out.length < count; i++) {
      const size = fixed || u32(stsz.body + 12 + out.length * 4);
      out.push({ at, size, time: 0, sync: !stss }); at += size;
    }
  }
  for (let i = 0, n = 0, time = 0; i < u32(stts.body + 4); i++) {
    for (let j = 0; j < u32(stts.body + 8 + i * 8) && n < out.length; j++) { out[n++].time = time / scale; time += u32(stts.body + 12 + i * 8); }
  }
  if (stss) for (let i = 0; i < u32(stss.body + 4); i++) { const s = out[u32(stss.body + 8 + i * 4) - 1]; if (s) s.sync = true; }
  return out;
}

/** { duration (seconds), taken, tracks: [[sample]] } from the whole moov box, or null. */
function parseMoov(data) {
  try {
    const moov = [...boxes(data)][0]; const mvhd = child(data, moov, 'mvhd');
    if (!mvhd) return null;
    const { scale, length } = timeField(data, mvhd);
    const tracks = [];
    for (const trak of boxes(data, moov.body, moov.end)) {
      if (trak.type !== 'trak') continue;
      const mdia = child(data, trak, 'mdia'); const mdhd = child(data, mdia, 'mdhd');
      const stbl = child(data, child(data, mdia, 'minf'), 'stbl');
      if (mdhd && stbl) tracks.push(samples(data, stbl, timeField(data, mdhd).scale));
    }
    return { duration: scale ? length / scale : 0, taken: takenOf(data, mvhd), tracks };
  } catch { return null; } // damaged header
}

/** The byte span [first, end) that holds everything between two points in time, starting at a key frame. Null if unknown. */
function spanFor(tracks, from, to) {
  let first = Infinity; let end = 0;
  for (const list of tracks) {
    let start = list.findIndex((s) => s.time >= from);
    if (start < 0) continue;
    while (start > 0 && !list[start].sync) start--;
    for (let i = start; i < list.length && list[i].time <= to; i++) { first = Math.min(first, list[i].at); end = Math.max(end, list[i].at + list[i].size); }
  }
  return end ? [first, end] : null;
}

module.exports = { findMoov, parseMoov, spanFor, boxes };
