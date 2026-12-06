'use strict';
/**
 * Lookalikes found by the face index (skill bh-faces): the same photo in another source or resolution.
 * The slideshow skips those copies and shows the kept one. Read-only; without the index nothing is skipped.
 */
const path = require('path');

const TTL_MS = 10 * 60_000;
let cache = null; let at = 0;

function paths() {
  if (cache && Date.now() - at < TTL_MS) return cache;
  cache = new Set(); at = Date.now();
  const file = process.env.BH_FACES_DB || (process.env.BH_FAMILY_DIR && path.join(process.env.BH_FAMILY_DIR, 'faces.db'));
  if (!file) return cache;
  let db;
  try {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(file, { readOnly: true });
    for (const r of db.prepare("SELECT path FROM photo WHERE status = 'duplicate' AND twin_of IS NOT NULL").iterate()) cache.add(r.path);
  } catch { /* no index yet, or an older one without lookalikes */ } finally { try { db?.close(); } catch { /* already closed */ } }
  return cache;
}
const reset = () => { cache = null; at = 0; };

module.exports = { paths, reset };
