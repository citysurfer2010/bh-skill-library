'use strict';
/**
 * Who may use the account, and the lock after a refused login. The lock is a file in the person's home, so a restarted
 * process does not try the same wrong password again (the account would be blocked). No credential is stored: only a
 * salted hash that says whether the credentials have changed since.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const credentials = () => ({ email: process.env.BH_DOCHUB_USER || '', password: process.env.BH_DOCHUB_PASSWORD || '' });

/** Throws unless this process runs for the owner of the account and the credentials are set. */
function assertOwner() {
  const owner = process.env.BH_DOCHUB_OWNER || '';
  const { email, password } = credentials();
  if (!owner || !email || !password) throw new Error('DocHub ist nicht eingerichtet (BH_DOCHUB_USER, BH_DOCHUB_PASSWORD, BH_DOCHUB_OWNER).');
  if (path.basename(process.env.HOME || '') !== owner) throw new Error('DocHub steht nur dem Kontoinhaber zur Verfügung.');
}

const file = () => path.join(process.env.HOME || '', '.config', 'bh-dochub', 'state.json');
let memory = null;

function read() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { return memory || {}; }
}

/** → false when the file could not be written; the change then only stays in memory. */
function write(change) {
  memory = { ...read(), ...change };
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${file()}.tmp`, JSON.stringify(memory), { mode: 0o600 });
    fs.renameSync(`${file()}.tmp`, file()); // never a half-written lock
    return true;
  } catch { return false; }
}

const hash = (salt) => { const c = credentials(); return crypto.scryptSync(`${c.email}\0${c.password}`, salt, 32).toString('hex'); };

function assertNotLocked() {
  const { lock, pauseUntil } = read();
  if (lock && hash(lock.salt) === lock.hash) throw new Error('DocHub-Anmeldung gesperrt: die Zugangsdaten wurden abgelehnt. Erst in BH Keys und der Gateway-Umgebung ändern; kein weiterer Versuch.');
  if (pauseUntil > Date.now()) throw new Error('DocHub bremst die Anmeldung, bitte später erneut versuchen.');
}

function lock() { const salt = crypto.randomBytes(16).toString('hex'); write({ lock: { salt, hash: hash(salt) }, pauseUntil: 0 }); }
const pause = (minutes) => write({ pauseUntil: Date.now() + minutes * 60_000 });
const resume = () => write({ pauseUntil: 0 });

/** For tests: what only the process remembers. */
const forget = () => { memory = null; };

/** Takes the credentials out of any text on its way out: the address is named "Kontoinhaber", the password never appears. */
function scrub(text) {
  const { email, password } = credentials();
  let out = String(text);
  if (password) out = out.split(password).join('***').split(encodeURIComponent(password)).join('***');
  for (const form of email ? [email, encodeURIComponent(email)] : []) out = out.replace(new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), 'Kontoinhaber');
  return out;
}

module.exports = { assertOwner, assertNotLocked, lock, pause, resume, scrub, credentials, read, write, forget };
