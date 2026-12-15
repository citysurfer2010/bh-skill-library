'use strict';
/**
 * Where a person keeps the folders of their properties in Google Drive (15.12.2026). Kept on the server only
 * (DATA_DIR/drive-places.json, not in git, the repo is public):
 * [{ id: "<Drive folder id>", label: "Wohnungen", users: ["login e-mail", …] }].
 * Each root holds one folder per property; their inner structure is the same everywhere (see property-folder.js).
 */
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./config');

const FILE = () => path.join(DATA_DIR, 'drive-places.json');

function rootsOf(email) {
  let list = [];
  try { list = JSON.parse(fs.readFileSync(FILE(), 'utf8')); } catch { return []; }
  const me = String(email).toLowerCase();
  return (Array.isArray(list) ? list : []).filter((r) => r && r.id && (r.users || []).map((u) => String(u).toLowerCase()).includes(me));
}

module.exports = { rootsOf, FILE };
