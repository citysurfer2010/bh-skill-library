'use strict';
/** The isolated worker (skill bh-faces) that cuts clips. Plain http, because a cut can take many minutes. */
const http = require('http');
const { Readable } = require('stream');

const TIMEOUT_MS = 25 * 60_000;

function request(method, route, { body, length, signal } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(route, process.env.BH_FACES_URL);
    const size = Buffer.isBuffer(body) ? body.length : length || 0;
    const req = http.request(url, { method, signal, timeout: TIMEOUT_MS, headers: { 'content-length': size } }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        if (res.statusCode === 422) return resolve(null);
        const code = { 503: 'BUSY', 507: 'ENOSPC' }[res.statusCode];
        if (res.statusCode !== 200) return reject(Object.assign(new Error(`Clip-Dienst antwortet mit ${res.statusCode}`), code ? { code } : {}));
        try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch (e) { reject(e); }
      });
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Clip-Dienst antwortet nicht')));
    req.on('error', reject);
    if (body instanceof Readable) { body.on('error', (e) => req.destroy(e)); body.pipe(req); } else req.end(body);
  });
}

const put = (job, at, size, body, signal, length) => request('PUT', `/work/${job}?at=${at}&size=${size}`, { body, length, signal });
const clip = (job, { live, from, to }, signal) => request('POST', `/clip/${job}?live=${live ? 1 : 0}${from === undefined ? '' : `&from=${from}&to=${to}`}`, { signal });
const drop = (job) => request('DELETE', `/work/${job}`);

module.exports = { put, clip, drop };
