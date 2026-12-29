'use strict';
/**
 * HTTP to dochub.com with one session per process. A read that answers 401 logs in again exactly once; a write is never
 * repeated. Redirects of a download are followed without cookies. Errors carry the status only, never a body.
 */
const guard = require('./guard.js');

/** Tests point this at a local server; there is deliberately no environment variable for it. */
const config = { base: 'https://dochub.com', uploadHosts: /^upload\.production\.dochub\.com$/, secure: true, pollMs: 3000, timeoutMs: 60_000 };

let jar = {};
let user = null; // answer of the sign-in
let pending = null;

const reset = () => { jar = {}; user = null; pending = null; };

function keep(res) {
  for (const line of res.headers.getSetCookie()) {
    const [pair] = line.split(';');
    const at = pair.indexOf('=');
    if (at > 0) jar[pair.slice(0, at).trim()] = pair.slice(at + 1).trim();
  }
}

function headers(extra) {
  const token = jar['XSRF-TOKEN'] ? decodeURIComponent(jar['XSRF-TOKEN']) : '';
  return {
    cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
    origin: config.base, referer: `${config.base}/`,
    ...(token ? { 'x-xsrf-token': token, 'x-csrf-token': token } : {}), ...extra,
  };
}

/** One request to DocHub itself; network failures are marked "unclear" because it may have arrived. */
async function send(method, route, { body, type = 'application/vnd.api+json', accept = 'application/vnd.api+json, application/json' } = {}) {
  let res;
  try {
    res = await fetch(`${config.base}${route}`, {
      method, redirect: 'manual', signal: AbortSignal.timeout(config.timeoutMs),
      headers: headers({ accept, ...(body ? { 'content-type': type } : {}) }),
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch { throw Object.assign(new Error('DocHub antwortet nicht'), { unclear: true }); }
  keep(res);
  return res;
}

async function signIn() {
  guard.assertNotLocked();
  jar = {};
  const page = await send('GET', '/sign-in', { accept: 'text/html' });
  if (page.status >= 400) throw new Error(`DocHub-Anmeldeseite antwortet ${page.status}`);
  const { email, password } = guard.credentials();
  // The pause is written before the attempt: a timeout or a crash must not allow the next try at once.
  if (!guard.pause(30)) throw new Error('DocHub: die Sperrdatei ist nicht schreibbar, deshalb keine Anmeldung.');
  const res = await send('POST', '/api/v1/users/sessions/sign-in', { type: 'application/json', body: { user: { email, password } } });
  if ([400, 401, 403, 422].includes(res.status)) { guard.lock(); throw new Error(`DocHub hat die Anmeldung abgelehnt (${res.status}). Gesperrt, bis die Zugangsdaten geändert sind.`); }
  if (res.status !== 200) throw new Error(`DocHub-Anmeldung antwortet ${res.status}; nächster Versuch frühestens in 30 Minuten.`);
  const data = await res.json().catch(() => ({}));
  if (data.otp_required_for_login) throw new Error('DocHub verlangt einen Einmalcode; das kann der Skill nicht.');
  guard.resume();
  return data;
}

async function login() {
  guard.assertOwner();
  if (user) return user;
  pending ||= signIn().then((u) => { user = u; return u; }).finally(() => { pending = null; });
  return pending;
}

/** → parsed answer. write: true marks a request that changes something (default for everything but GET). */
async function request(method, route, { body, write = method !== 'GET' } = {}) {
  await login();
  let res = await send(method, route, { body });
  if (res.status === 401) {
    user = null;
    if (write) throw Object.assign(new Error('DocHub-Sitzung abgelaufen; nichts wurde wiederholt.'), { status: 401 });
    await login();
    res = await send(method, route, { body });
  }
  // Only a clear 4xx says that nothing happened.
  const rejected = res.status >= 400 && res.status < 500 && res.status !== 408;
  if (!res.ok) throw Object.assign(new Error(`DocHub antwortet ${res.status} (${route.split('?')[0]})`), { status: res.status, unclear: !rejected });
  return res.status === 204 ? {} : res.json().catch(() => { throw Object.assign(new Error('DocHub-Antwort unlesbar'), { unclear: true }); });
}

/** The body, given up as soon as it is larger than allowed. */
async function limited(res, max) {
  const tooLarge = () => new Error('Die Datei ist zu groß');
  if (Number(res.headers.get('content-length')) > max) throw tooLarge();
  const chunks = []; let size = 0;
  for await (const chunk of res.body || []) {
    size += chunk.length;
    if (size > max) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** A file of DocHub; a foreign host it redirects to gets no cookies and may not lead back to DocHub. */
async function download(route, max) {
  await login();
  let res = await send('GET', route, { accept: 'application/pdf' });
  if (res.status === 401) { user = null; await login(); res = await send('GET', route, { accept: 'application/pdf' }); }
  const home = new URL(config.base).origin;
  let current = new URL(route, config.base);
  let foreign = false;
  for (let hop = 0; hop < 3 && res.status >= 300 && res.status < 400; hop += 1) {
    current = new URL(res.headers.get('location'), current);
    if (config.secure && current.protocol !== 'https:') throw new Error('DocHub leitet auf eine unsichere Adresse weiter');
    if (current.origin === home) {
      if (foreign) throw new Error('Ein fremder Host leitet zurück zu DocHub; abgebrochen');
      res = await send('GET', `${current.pathname}${current.search}`, { accept: 'application/pdf' });
    } else {
      foreign = true;
      res = await fetch(current, { redirect: 'manual', signal: AbortSignal.timeout(config.timeoutMs) });
    }
  }
  if (res.status !== 200) throw new Error(`Download antwortet ${res.status}`);
  const bytes = await limited(res, max);
  if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('Der Download ist kein PDF');
  return bytes;
}

module.exports = { config, login, request, download, reset };
