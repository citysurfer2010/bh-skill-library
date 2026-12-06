'use strict';
/** Where the photos come from and which files count as pictures. Pure rules, no Synology access. */
const { isHidden } = require('../../../bh-nas/server/lib/photo-pick.js');

const MIN_BYTES = 150 * 1024;
const MAX_BYTES = 14 * 1024 * 1024;
const LAYOUTS = new Set(['albums', 'year-month']);

/**
 * Sources come from BH_FACES_SOURCES, comma separated, each `id:layout:root` or `id:layout:root:local`.
 * Layout "albums": folders in root that start with a year. "year-month": root/YYYY/YYYY-MM.
 * "local": a folder on this server that holds copies of the newest files under the same relative path.
 * The real list lives in the server's .env (no private folder names in this public repo).
 * Without the variable only the classic album folder is read.
 */
function sources() {
  const raw = (process.env.BH_FACES_SOURCES || '').trim();
  if (!raw) return [{ id: 'bilder', root: process.env.BH_NAS_PHOTO_ROOT || '/Bilder', layout: 'albums' }];
  const seen = new Set();
  const abs = (p) => typeof p === 'string' && p.startsWith('/') && !p.split('/').includes('..');
  return raw.split(',').map((entry) => {
    const [id, layout, root, local, extra] = entry.trim().split(':');
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id || '') || seen.has(id) || !LAYOUTS.has(layout) || !abs(root) || (local !== undefined && !abs(local)) || extra !== undefined) {
      throw new Error('BH_FACES_SOURCES: jede Quelle als id:layout:root[:local], id eindeutig, layout albums oder year-month, Pfade absolut');
    }
    seen.add(id);
    return { id, root: root.replace(/\/+$/, ''), layout, ...(local ? { local } : {}) };
  });
}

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
