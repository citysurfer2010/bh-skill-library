'use strict';
/** A hand-made MOV header: one video track, one sample per second, every fourth a key frame, moov behind the data. */
const u32 = (...v) => Buffer.concat(v.map((x) => { const b = Buffer.alloc(4); b.writeUInt32BE(x); return b; }));
const box = (type, ...body) => { const data = Buffer.concat(body); return Buffer.concat([u32(data.length + 8), Buffer.from(type, 'latin1'), data]); };
const full = (type, ...body) => box(type, u32(0), ...body);

function mov(seconds, { sampleBytes = 1000, created = '2024-08-02T11:30:00+0200' } = {}) {
  const ftyp = box('ftyp', Buffer.from('qt  '), u32(0));
  const mdat = box('mdat', Buffer.alloc(seconds * sampleBytes, 7));
  const first = ftyp.length + 8;
  const stbl = box('stbl', full('stts', u32(1, seconds, 600)), full('stsc', u32(1, 1, seconds, 1)), full('stsz', u32(sampleBytes, seconds)),
    full('stco', u32(1, first)), full('stss', u32(Math.ceil(seconds / 4), ...Array.from({ length: Math.ceil(seconds / 4) }, (_, i) => i * 4 + 1))));
  const time = full('mvhd', u32(0, 0, 600, seconds * 600));
  const trak = box('trak', box('mdia', full('mdhd', u32(0, 0, 600, seconds * 600)), box('minf', stbl)));
  const moov = box('moov', time, trak, box('meta', Buffer.from(created || '', 'latin1')));
  return Buffer.concat([ftyp, mdat, moov]);
}

/** A Synology opener over in-memory files; ranges: false mimics a server that ignores them. */
function opener(files, { ranges = true, log = [] } = {}) {
  const { Readable } = require('stream');
  return async (params, { range } = {}) => {
    const file = JSON.parse(params.path)[0]; const data = files[file];
    log.push({ file, range });
    const answer = (status, body, headers) => Object.assign(Readable.from([body]), { statusCode: status, headers: { 'content-type': 'video/quicktime', ...headers } });
    if (!data) return answer(200, Buffer.from('{"success":false,"error":{"code":408}}'), { 'content-type': 'application/json' });
    if (!range || !ranges) return answer(200, data, {});
    return answer(206, data.subarray(range[0], range[1] + 1), { 'content-range': `bytes ${range[0]}-${range[1]}/${data.length}` });
  };
}

module.exports = { mov, opener, box, full, u32 };
