'use strict';
/**
 * Optional ping to the caller when a job changes state, so nobody has to poll. Only platform-internal addresses
 * (a bare host name such as the app's container, or a private IP) and plain http: a public address would let a job
 * report to the outside. The ping holds no secret and no page content: the caller asks browser_job_status for details.
 */
const net = require('net');
const guard = require('./guard');
const { Fail } = require('./errors');

/** → the normalized URL, or throws Fail(input). */
function accept(input) {
  let u;
  try { u = new URL(String(input)); } catch { throw new Fail('input', 'webhookUrl ist keine gültige Adresse.'); }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const internal = net.isIP(host) ? guard.isPrivateIp(host) : !host.includes('.') && host !== 'localhost';
  if (u.protocol !== 'http:' || u.username || u.password || !internal) throw new Fail('input', 'webhookUrl: nur interne Plattform-Adressen mit http, zum Beispiel http://app:3000/hook.');
  return u.href;
}

let post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
const setPost = (fn) => { post = fn || post; };
/** Fire and forget; a caller that is away does not hold up the job. */
const ping = (url, body) => { if (url) Promise.resolve(post(url, body)).catch(() => {}); };

module.exports = { accept, ping, setPost };
