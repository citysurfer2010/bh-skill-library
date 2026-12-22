'use strict';
/**
 * Which addresses the browser may open: http and https only, never the private network, not even after a redirect
 * (the browser asks this guard for every single request). A host name counts only if every address it resolves to
 * is public.
 */
const net = require('net');
const dns = require('dns').promises;
const testmode = require('./testmode');

const V4_PRIVATE = [
  [[0, 0, 0, 0], 8], [[10, 0, 0, 0], 8], [[100, 64, 0, 0], 10], [[127, 0, 0, 0], 8], [[169, 254, 0, 0], 16],
  [[172, 16, 0, 0], 12], [[192, 0, 0, 0], 24], [[192, 168, 0, 0], 16], [[198, 18, 0, 0], 15], [[224, 0, 0, 0], 3],
];
const toInt = (parts) => parts.reduce((n, p) => n * 256 + p, 0);
function privateV4(ip) {
  const n = toInt(ip.split('.').map(Number));
  return V4_PRIVATE.some(([base, bits]) => { const size = 2 ** (32 - bits); return Math.floor(n / size) === Math.floor(toInt(base) / size); });
}
/** Expands an IPv6 address into 8 groups of 16 bits. */
function groups6(ip) {
  const clean = ip.split('%')[0].toLowerCase();
  const tail = clean.match(/(\d+\.\d+\.\d+\.\d+)$/);
  let text = clean;
  if (tail) { const p = tail[1].split('.').map(Number); text = `${clean.slice(0, -tail[1].length)}${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`; }
  const [head, rest] = text.split('::');
  const a = head ? head.split(':') : []; const b = rest === undefined ? [] : rest ? rest.split(':') : [];
  const fill = rest === undefined ? [] : Array(8 - a.length - b.length).fill('0');
  return [...a, ...fill, ...b].map((g) => parseInt(g || '0', 16));
}
const v4of = (g) => `${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`;
function privateV6(ip) {
  const g = groups6(ip);
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return privateV4(v4of(g)); // v4 mapped
  if (g.slice(0, 6).every((x) => x === 0)) return true; // ::, ::1 and v4 compatible
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // link local
  if ((g[0] & 0xff00) === 0xff00) return true; // multicast
  if (g[0] === 0x64 && g[1] === 0xff9b) return privateV4(v4of(g)); // NAT64
  return false;
}
const isPrivateIp = (ip) => (net.isIPv4(ip) ? privateV4(ip) : net.isIPv6(ip) ? privateV6(ip) : true);

const NAMES = /(^|\.)(localhost|local|internal|lan|home|corp|intranet|localdomain)$/;
const DENIED = 'Diese Adresse ist nicht erlaubt (nur öffentliche http- und https-Seiten).';
let exemption = () => false; // set by tests only: the local test page
const setExemption = (fn) => { exemption = fn || (() => false); };

const CACHE_MS = 60_000;
const cache = new Map();
const realLookup = (host) => dns.lookup(host, { all: true, verbatim: true });
let lookup = realLookup;
const setLookup = (fn) => { lookup = fn || realLookup; cache.clear(); };

/** → { ok: true, url } or { ok: false, error }. */
async function check(input) {
  let u;
  try { u = new URL(String(input)); } catch { return { ok: false, error: 'Das ist keine gültige Adresse.' }; }
  if (testmode.loopback(u) || exemption(u)) return { ok: true, url: u.href };
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Nur http- und https-Adressen sind erlaubt.' };
  if (u.username || u.password) return { ok: false, error: 'Adressen mit Zugangsdaten sind nicht erlaubt.' };
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host) return { ok: false, error: DENIED };
  if (net.isIP(host)) return isPrivateIp(host) ? { ok: false, error: DENIED } : { ok: true, url: u.href };
  if (NAMES.test(host) || !host.includes('.')) return { ok: false, error: DENIED };
  // Only the verdict about the host is cached; the address in the answer is always the one asked for.
  const answer = (v) => (v.ok ? { ok: true, url: u.href } : v);
  const hit = cache.get(host);
  if (hit && Date.now() - hit.at < CACHE_MS) return answer(hit.verdict);
  let verdict;
  try {
    const addresses = await lookup(host);
    verdict = addresses.length && addresses.every((a) => !isPrivateIp(a.address)) ? { ok: true } : { ok: false, error: DENIED };
  } catch { verdict = { ok: false, error: 'Die Adresse lässt sich nicht auflösen.' }; }
  cache.set(host, { at: Date.now(), verdict });
  return answer(verdict);
}

/**
 * For the gate, which opens the connection itself: → the address to connect to, checked with this very look-up, or null.
 * A name that answers differently a moment later cannot lead anywhere else.
 */
async function pin(input) {
  const verdict = await check(input);
  if (!verdict.ok) return null;
  const u = new URL(verdict.url); const host = u.hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return host;
  try {
    const addresses = await lookup(host);
    const allowed = testmode.loopback(u) || exemption(u) || addresses.every((a) => !isPrivateIp(a.address));
    return addresses.length && allowed ? addresses[0].address : null;
  } catch { return null; }
}

module.exports = { check, pin, isPrivateIp, setExemption, setLookup };
