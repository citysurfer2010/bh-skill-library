'use strict';
/** Shared by the login suites: the app with browser_login as a stand-in, the person's entries and calls. */
const crypto = require('node:crypto');
process.env.DATA_DIR = require('./helpers').tmpDir(); // own database, also in the coverage run
const { startApp, appHeaders, entry } = require('./helpers');
const gateway = require('../lib/gateway');

const me = 'erika.anmeldung@beispiel.de';
const calls = []; const printed = []; const originals = {};
let t; let answer;

async function start() {
  for (const k of ['log', 'warn', 'error', 'info']) { originals[k] = console[k]; console[k] = (...a) => printed.push(a.join(' ')); }
  t = await startApp();
  gateway.setImpl(async (user, name, args) => { calls.push({ user, name, args }); return answer(); });
}
async function stop() { gateway.setImpl(); await t.close(); Object.assign(console, originals); }

/** What browser_login answers next: a function, or an object with says(). */
const answers = (fn) => { answer = fn; };
const says = (o) => answers(() => JSON.stringify(o));
const call = (url, opts) => t.call(url, opts);
const make = async (over) => (await call('/api/portals', { method: 'POST', as: me, body: entry({ auto: true, ...over }) })).json();
const change = (id, over) => call(`/api/portals/${id}`, { method: 'PUT', as: me, body: entry({ auto: true, ...over }) });
const login = (id, body = { purpose: 'Abrechnung holen' }) => call(`/api/external/portals/${id}/login`, { method: 'POST', headers: appHeaders(me), body });
/** The owner's click "Eine Anmeldung erlauben" (bank entries need it for every sign-in). */
const allow = (id, as = me) => call(`/api/portals/${id}/allow-login`, { method: 'POST', as, body: {} });
const BANK_URL = 'https://konto.beispiel.de/login';
const one = async (id) => (await call(`/api/portals/${id}`, { as: me })).json();
/** Time passes: the last sent attempts are `minutes` ago. */
const later = (minutes = 11) => require('../lib/db').getDb().prepare('UPDATE login_sent SET at = ?').run(new Date(Date.now() - minutes * 60_000).toISOString());
const reset = () => require('../lib/db').getDb().exec('DELETE FROM login_locks; DELETE FROM login_sent;');
const lastLog = async () => (await (await call('/api/log', { as: me })).json()).items[0];

function open(sealed) {
  const raw = Buffer.from(sealed, 'base64url');
  const d = crypto.createDecipheriv('aes-256-gcm', Buffer.from(process.env.BH_KEYS_BROWSER_KEY, 'hex'), raw.subarray(0, 12));
  d.setAAD(Buffer.from('bh-browser-login-v1'));
  d.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
}

module.exports = { me, calls, printed, start, stop, answers, says, call, make, change, login, allow, BANK_URL, one, later, reset, lastLog, open, entry };
