'use strict';
/** Upright width and height from the start of a JPEG or HEIC file. No picture is decoded. */
const exifTurned = (buf, at) => {
  const order = buf.toString('latin1', at, at + 2);
  if (order !== 'II' && order !== 'MM') return false;
  const u16 = (o) => (order === 'II' ? buf.readUInt16LE(at + o) : buf.readUInt16BE(at + o));
  const u32 = (o) => (order === 'II' ? buf.readUInt32LE(at + o) : buf.readUInt32BE(at + o));
  const ifd = u32(4);
  for (let i = 0, n = Math.min(u16(ifd), 200); i < n; i++) if (u16(ifd + 2 + i * 12) === 0x0112) return u16(ifd + 10 + i * 12) >= 5;
  return false;
};

function jpegSize(buf) {
  let turned = false;
  for (let i = 2; i + 9 < buf.length && buf[i] === 0xFF;) {
    const marker = buf[i + 1]; const length = buf.readUInt16BE(i + 2);
    if (marker === 0xE1 && buf.toString('latin1', i + 4, i + 8) === 'Exif') turned = exifTurned(buf, i + 10);
    if (marker >= 0xC0 && marker <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(marker)) {
      const h = buf.readUInt16BE(i + 5); const w = buf.readUInt16BE(i + 7);
      return turned ? { width: h, height: w } : { width: w, height: h };
    }
    i += 2 + length;
  }
  return null;
}

/** HEIC lists the size of every tile and thumbnail; the picture itself is the largest one. */
function heifSize(buf) {
  let best = null;
  for (let i = buf.indexOf('ispe', 0, 'latin1'); i >= 0 && i + 16 <= buf.length; i = buf.indexOf('ispe', i + 4, 'latin1')) {
    const width = buf.readUInt32BE(i + 8); const height = buf.readUInt32BE(i + 12);
    if (!best || width * height > best.width * best.height) best = { width, height };
  }
  const turn = buf.indexOf('irot', 0, 'latin1');
  return best && turn >= 0 && buf[turn + 4] % 2 ? { width: best.height, height: best.width } : best;
}

function imageSize(buf) {
  try {
    if (buf[0] === 0xFF && buf[1] === 0xD8) return jpegSize(buf);
    return buf.toString('latin1', 4, 8) === 'ftyp' ? heifSize(buf) : null;
  } catch { return null; } // cut off or damaged
}

module.exports = { imageSize };
