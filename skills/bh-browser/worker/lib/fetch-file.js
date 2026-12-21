'use strict';
/**
 * Fetches a file with the cookies of the session, streamed so that the size limit holds in memory. Every hop must be
 * https to a public address, and the connection goes to exactly the address that was checked.
 */
const http = require('http');
const https = require('https');
const dns = require('dns');
const guard = require('./guard');
const testmode = require('./testmode');
const { Fail } = require('./errors');

const TIMEOUT_MS = 60_000;
const tooLarge = () => new Fail('input', 'Die Datei ist größer als 10 MB.');

function publicLookup(host, options, cb) {
  dns.lookup(host, { all: true }, (err, list) => {
    if (err || !list.length || list.some((a) => guard.isPrivateIp(a.address))) return cb(err || new Error('private address'));
    return options?.all ? cb(null, list) : cb(null, list[0].address, list[0].family);
  });
}

/**
 * One request without following redirects. limit(status, headers) says how many bytes the body may have.
 * → { status, headers, body }, a redirect without body.
 */
function send(u, { method = 'GET', headers, data, limit, signal }) {
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).request(u, { method, headers, lookup: publicLookup, signal }, (res) => {
      const { statusCode: status } = res;
      if (status >= 300 && status < 400 && res.headers.location) { res.destroy(); return resolve({ status, headers: res.headers }); }
      const max = limit(status, res.headers);
      if (Number(res.headers['content-length']) > max) { res.destroy(); return reject(tooLarge()); }
      const parts = []; let size = 0;
      res.on('data', (c) => { size += c.length; if (size > max) { res.destroy(); reject(tooLarge()); } else parts.push(c); });
      res.on('end', () => resolve({ status, headers: res.headers, body: Buffer.concat(parts) }));
      res.on('error', reject);
      return undefined;
    });
    req.on('error', reject);
    req.end(data || undefined);
  });
}

/** → { body, disposition, url } */
async function fetchFile(context, address, { max, userAgent }) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = address;
  for (let hop = 0; hop < 6; hop++) {
    const checked = await guard.check(url);
    if (!checked.ok) throw new Fail('input', checked.error);
    const u = new URL(checked.url);
    if (u.protocol !== 'https:' && !testmode.loopback(u)) throw new Fail('input', 'Dateien gibt es nur über https.');
    const headers = { 'user-agent': userAgent, 'accept-encoding': 'identity', ...(await cookieHeader(context, u.href)) };
    let got;
    try { got = await send(u, { headers, limit: () => max, signal }); } catch (e) {
      throw e instanceof Fail ? e : new Fail('state', 'Die Datei ließ sich nicht laden.');
    }
    if (got.body) {
      if (got.status !== 200) throw new Fail('state', `Das Portal liefert die Datei nicht (${got.status}).`);
      return { body: got.body, disposition: got.headers['content-disposition'], url: u.href };
    }
    url = new URL(got.headers.location, u).href;
  }
  throw new Fail('state', 'Zu viele Weiterleitungen.');
}
const cookieHeader = async (context, url) => {
  const cookie = (await context.cookies(url)).map((c) => `${c.name}=${c.value}`).join('; ');
  return cookie ? { cookie } : {};
};

module.exports = { fetchFile, send, cookieHeader, TIMEOUT_MS };
