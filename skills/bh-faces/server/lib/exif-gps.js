'use strict';
/** Reads place and altitude from the EXIF header at the start of a JPEG or HEIC. No image is decoded, nothing leaves the server. */
const GPS_IFD = 0x8825;
const MARK = Buffer.from('Exif\0\0', 'latin1');

function reader(buf, base) {
  const order = buf.toString('latin1', base, base + 2);
  if (order !== 'II' && order !== 'MM') return null;
  const little = order === 'II';
  const u16 = (o) => (little ? buf.readUInt16LE(base + o) : buf.readUInt16BE(base + o));
  const u32 = (o) => (little ? buf.readUInt32LE(base + o) : buf.readUInt32BE(base + o));
  return u16(2) === 42 ? { u16, u32, byte: (o) => buf[base + o] } : null;
}

function entries(r, at) {
  const out = new Map();
  for (let i = 0, n = Math.min(r.u16(at), 200); i < n; i++) { const o = at + 2 + i * 12; out.set(r.u16(o), { count: r.u32(o + 4), at: o + 8 }); }
  return out;
}

function gpsAt(buf, base) {
  const r = reader(buf, base);
  if (!r) return null;
  const pointer = entries(r, r.u32(4)).get(GPS_IFD);
  if (!pointer) return null;
  const gps = entries(r, r.u32(pointer.at));
  const ratio = (o) => { const d = r.u32(o + 4); return d ? r.u32(o) / d : NaN; };
  const degrees = (tag, ref, negative) => {
    const v = gps.get(tag); const s = gps.get(ref);
    if (!v || !s || v.count !== 3) return NaN;
    const o = r.u32(v.at); const deg = ratio(o) + ratio(o + 8) / 60 + (ratio(o + 16) || 0) / 3600;
    return String.fromCharCode(r.byte(s.at)) === negative ? -deg : deg;
  };
  const lat = degrees(2, 1, 'S'); const lon = degrees(4, 3, 'W');
  if (!(Math.abs(lat) <= 90) || !(Math.abs(lon) <= 180) || (!lat && !lon)) return null;
  const height = gps.get(6); const below = gps.get(5);
  const alt = height ? ratio(r.u32(height.at)) * (below && r.byte(below.at) === 1 ? -1 : 1) : NaN;
  return { lat: Number(lat.toFixed(4)), lon: Number(lon.toFixed(4)), alt: Number.isFinite(alt) ? Math.round(alt) : null };
}

/** { found: header seen, gps: { lat, lon, alt } | null }. found = false means: the header is not in this piece of the file. */
function readGps(buf) {
  let found = false;
  for (let i = buf.indexOf(MARK), tries = 0; i >= 0 && tries < 5; i = buf.indexOf(MARK, i + 6), tries++) {
    try { if (reader(buf, i + 6)) { found = true; const gps = gpsAt(buf, i + 6); if (gps) return { found, gps }; } } catch { /* cut off or damaged: try the next mark */ }
  }
  return { found, gps: null };
}

module.exports = { readGps };
