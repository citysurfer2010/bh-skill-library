/**
 * Where a person keeps the folders of their properties (21.12.2026): [{ id: "<Drive folder id>", label }] in
 * ~/.config/bh-google-workspace/drive-places.json, one file per login (not in git, the repo is public).
 * Each root holds one folder per property; their inner structure is the same everywhere (filing-rules.js).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { CFG_DIR } = require('./config.js');

const FILE = () => path.join(CFG_DIR, 'drive-places.json');
const MAX_ROOTS = 20;
const clean = (list) => (Array.isArray(list) ? list : []).filter((r) => r && /^[\w-]{10,100}$/.test(String(r.id || ''))).map((r) => ({ id: String(r.id), label: String(r.label || '').slice(0, 120) }));

function get() {
  try { return clean(JSON.parse(fs.readFileSync(FILE(), 'utf8'))); } catch { return []; }
}

function set(roots) {
  const list = clean(roots);
  if (Array.isArray(roots) && roots.length > MAX_ROOTS) throw new Error(`Höchstens ${MAX_ROOTS} Wurzelordner`);
  if (list.length !== (Array.isArray(roots) ? roots.length : 0)) throw new Error('Jede Wurzel braucht eine Ordner-Id (10 bis 100 Zeichen: Buchstaben, Ziffern, - und _)');
  fs.mkdirSync(CFG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(FILE(), JSON.stringify(list, null, 2), { mode: 0o600 });
  fs.chmodSync(FILE(), 0o600); // also when the file existed before
  return list;
}

module.exports = { get, set, FILE };
