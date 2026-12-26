'use strict';
/** Size and change time of many files with one question to the Synology. */
const { call } = require('./dsm.js');

const PER_CALL = 200;

/** Map path -> { size, mtime }, or null for a file that is gone. A path without a clear answer is not in the map. */
async function stamps(paths) {
  const out = new Map();
  for (let i = 0; i < paths.length; i += PER_CALL) {
    const some = paths.slice(i, i + PER_CALL);
    let files;
    try { ({ files } = await call('SYNO.FileStation.List', 2, 'getinfo', { path: JSON.stringify(some), additional: JSON.stringify(['size', 'time']) })); } catch (e) {
      if (e.code !== 408) throw e;
      // One missing file fails the whole question: ask in halves until it is found.
      if (some.length === 1) out.set(some[0], null);
      else for (const half of [some.slice(0, some.length >> 1), some.slice(some.length >> 1)]) for (const [k, v] of await stamps(half)) out.set(k, v);
      continue;
    }
    for (const f of files) {
      if (!some.includes(f.path)) continue;
      if (f.code === 408) out.set(f.path, null);
      else if (f.additional) out.set(f.path, { size: f.additional.size, mtime: f.additional.time?.mtime || 0 });
    }
  }
  return out;
}

module.exports = { stamps };
