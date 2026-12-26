'use strict';
/** Shared setup of the picture store tests: an index of two years and a Synology that can be nas.slow, hang or lose files. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-speed-'));
process.on('exit', () => fs.rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { HOME: dir, BH_FAMILY_DIR: dir, BH_NAS_TOOLS: 'photos' });
fs.mkdirSync(path.join(dir, '.config/bh-nas'), { recursive: true });
fs.writeFileSync(path.join(dir, '.config/bh-nas/.env'), 'BH_NAS_USER=a\nBH_NAS_PASSWORD=b\n');
fs.writeFileSync(path.join(dir, 'places.tsv'), 'Musterstadt\t52.5\t13.4\tDE\nMeerort\t43.5\t16.4\tHR\n');

/** The start of a JPEG of this size: enough to read its dimensions. */
const jpeg = (width, height, pad = 100) => { const sof = Buffer.from([0xFF, 0xD8, 0xFF, 0xC0, 0, 17, 8, 0, 0, 0, 0, 3]); sof.writeUInt16BE(height, 7); sof.writeUInt16BE(width, 9); return Buffer.concat([sof, Buffer.alloc(pad)]); };

require('../../../bh-faces/server/lib/store.js').open(); // the index as the face service makes it
const db = new DatabaseSync(path.join(dir, 'faces.db'));
let no = 0;
const photo = (day, lat, lon) => {
  no++; const a = `/cloud/${day.slice(0, 7)}`; db.prepare('INSERT OR IGNORE INTO album(path, name, sort, source) VALUES (?, ?, ?, ?)').run(a, day.slice(0, 7), day.slice(0, 7).replace('-', ''), 'icloud-test');
  db.prepare("INSERT INTO photo(path, album, size, status, kind, taken, pixels, face_count, lat, lon, alt, phash) VALUES (?, ?, ?, 'done', 'jpeg', ?, 12000000, 0, ?, ?, 5, ?)")
    .run(`${a}/IMG_${no}.JPG`, a, 500_000 + no, `${day.replace(/-/g, ':')} ${String(8 + (no % 12)).padStart(2, '0')}:${String(no % 60).padStart(2, '0')}:00`, lat, lon, (BigInt(no) * 0x9E3779B97F4A7C15n & 0xFFFFFFFFFFFFFFFFn).toString(16).padStart(16, '0'));
};
for (let d = 1; d <= 28; d++) photo(`2024-05-${String(d).padStart(2, '0')}`, 52.52, 13.41);
for (let d = 1; d <= 6; d++) for (let i = 0; i < 12; i++) photo(`2024-08-0${d}`, 43.51, 16.44);

const dsm = require('../lib/dsm.js');
const shows = require('../lib/photo-shows.js');
const photos = require('../lib/photos.js');
const stored = require('../lib/film-photos.js');
const pace = require('../lib/film-pace.js');
const deliver = require('../lib/film-deliver.js');
const prepare = require('../lib/film-prepare.js');

const nas = { running: 0, most: 0, downloads: 0, slow: 0, headerReads: 0, infoHangs: false, down: false };
const asked = []; const gone = new Set(); const changed = new Set(); const hangs = new Set(); const loadedPaths = [];
const answer = (data) => ({ type: 'application/json', body: Buffer.from(JSON.stringify({ success: true, data })), truncated: false });
dsm.setTransport(async (p) => {
  if (p.method === 'login') return { type: 'application/json', body: Buffer.from('{"success":true,"data":{"sid":"S"}}'), truncated: false };
  if (p.method === 'getinfo') { asked.push(JSON.parse(p.path)); if (nas.infoHangs) return new Promise(() => {}); return answer({ files: JSON.parse(p.path).map((f) => (gone.has(f) ? { path: f, code: 408 } : { path: f, additional: { size: changed.has(f) ? 2 : 1, time: { mtime: 5 } } })) }); }
  if (p.api === 'SYNO.FileStation.Info') { if (nas.down) throw new Error('weg'); return answer({}); }
  if (p.method === 'download') loadedPaths.push(JSON.parse(p.path)[0]);
  if (hangs.has(JSON.parse(p.path)[0])) return new Promise(() => {});
  nas.downloads++; nas.most = Math.max(nas.most, ++nas.running);
  await new Promise((r) => setTimeout(r, nas.slow));
  nas.running--;
  return { type: 'image/jpeg', body: jpeg(4000, 3000), truncated: false };
});
const { Readable } = require('node:stream');
dsm.setOpener(async () => { nas.headerReads++; return Object.assign(Readable.from([jpeg(4000, 3000)]), { statusCode: 206, headers: { 'content-type': 'image/jpeg' } }); });
const fits = [];
photos.setConverter(async (body, fit) => { fits.push(fit); return jpeg(1440, 1080); });
const holiday = () => shows.list().find((s) => s.type === 'event' && s.kind === 'summer').id;
const fake = (sent, asks) => async (method, route, body = {}) => {
  sent.push({ method, route, ...body });
  if (method === 'POST') return { id: 'f1' };
  if (route.startsWith('/screen-film/wish')) return { silent: true };
  return method === 'GET' ? asks.shift() || { done: true } : {};
};
module.exports = { nas, dir, db, dsm, shows, stored, pace, deliver, prepare, Readable, jpeg, fake, holiday, fits, asked, gone, changed, hangs, loadedPaths };
