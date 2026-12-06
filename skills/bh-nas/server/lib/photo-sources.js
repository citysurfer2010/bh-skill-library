'use strict';
/** Where the family photos live on the Synology. Shared by the slideshow and the face index (skill bh-faces). */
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

module.exports = { sources };
