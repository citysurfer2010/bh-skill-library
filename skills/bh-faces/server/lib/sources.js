'use strict';
/** Which files count as pictures for the face index. Pure rules, no Synology access. The sources live in bh-nas, the slideshow reads the same. */
const { isHidden } = require('../../../bh-nas/server/lib/photo-pick.js');

const MIN_BYTES = 150 * 1024;
const MAX_BYTES = 14 * 1024 * 1024;
const { sources } = require('../../../bh-nas/server/lib/photo-sources.js');

const KIND_BY_EXT = { jpg: 'jpeg', jpeg: 'jpeg', png: 'png', heic: 'heif', heif: 'heif' };
const ext = (name) => (/\.([^./]+)$/.exec(name)?.[1] || '').toLowerCase();
const kindOfName = (name) => KIND_BY_EXT[ext(name)] || null;
const VIDEO = new Set(['mov', 'mp4', 'm4v', 'avi', '3gp', 'mkv']);
const CONTENT_TYPE = { jpeg: 'image/jpeg', png: 'image/png', heif: 'image/heic' };
const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

/** Decides by the bytes, not the name: phones save JPEGs as .HEIC and the other way round. */
function sniff(b) {
  if (!b || b.length < 2) return null;
  if (b[0] === 0xFF && b[1] === 0xD8) return 'jpeg';
  if (b.length < 12) return null;
  if (b.readUInt32BE(0) === 0x89504E47) return 'png';
  if (b.toString('latin1', 4, 8) === 'ftyp' && HEIF_BRANDS.has(b.toString('latin1', 8, 12))) return 'heif';
  return null;
}

const stem = (f) => `${f.path.replace(/\/[^/]*$/, '')}/${f.name.replace(/\.[^.]*$/, '').replace(/_HEVC$/i, '').toLowerCase()}`;

/** Splits a folder listing into pictures to analyse and counts of what is left out: live photo clips, videos, other files. */
function classify(entries) {
  const files = entries.filter((f) => !f.isdir && !isHidden(f.name));
  const stills = new Set(files.filter((f) => kindOfName(f.name)).map(stem));
  const pictures = []; const skipped = { live: 0, video: 0, other: 0 };
  for (const f of files) {
    const e = ext(f.name);
    if (VIDEO.has(e)) {
      if (/_HEVC\.[^.]+$/i.test(f.name) || stills.has(stem(f))) skipped.live++; else skipped.video++;
    } else if (kindOfName(f.name) && f.additional?.size >= MIN_BYTES && f.additional.size <= MAX_BYTES) pictures.push(f);
    else skipped.other++;
  }
  return { pictures, skipped };
}

module.exports = { sources, kindOfName, sniff, classify, CONTENT_TYPE, MIN_BYTES, MAX_BYTES };
