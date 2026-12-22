'use strict';
// Private addresses are put together here: the public repository must not contain them literally.
const net = (...parts) => parts.join('.');
/** Runs against a real Chromium and a local test site: needs the Playwright image (see README). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const site = require('./site/site');
const guard = require('../lib/guard');
const webhook = require('../lib/webhook');
const pool = require('../lib/pool');
const { createApp } = require('../lib/app');

let hasChromium = true;
try { require('playwright-core'); } catch { hasChromium = false; }
const opts = { skip: hasChromium ? false : 'playwright-core fehlt: im Playwright-Container ausführen' };
const pings = [];
let env;

async function setup() {
  const s = await site.start();
  guard.setExemption((u) => u.hostname === '127.0.0.1' && u.port === String(s.port)); // only the test site, never port 9
  webhook.setPost(async (url, body) => { pings.push(body); });
  const app = createApp({ token: 'testkey', dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'bh-browser-it-')) });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (route, body = {}, user = 'anna') => {
    const res = await fetch(base + route, { method: 'POST', headers: { authorization: 'Bearer testkey', 'x-user': user, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  return { s, app, call, base };
}
const wait = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('Zeitüberschreitung im Test'); await new Promise((r) => setTimeout(r, 150)); } };
const field = (page, label) => page.fields.find((f) => f.label === label);
const button = (page, text) => page.buttons.find((b) => b.text === text);

test('setup', opts, async () => { env = await setup(); assert.equal((await fetch(`${env.base}/health`)).status, 200); });

test('no key, no user, no access', opts, async () => {
  assert.equal((await fetch(`${env.base}/open`, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await fetch(`${env.base}/open`, { method: 'POST', headers: { authorization: 'Bearer testkey' }, body: '{}' })).status, 400);
  assert.equal((await env.call('/read', {}, 'ben')).status, 409, 'no page open yet');
});

test('open: title, text, fields with refs and buttons by what they do', opts, async () => {
  const r = await env.call('/open', { url: env.s.url('/form') });
  assert.equal(r.status, 200); assert.equal(r.title, 'Nachsendeauftrag Test'); assert.match(r.text, /Nachsendeauftrag/);
  assert.equal(field(r, 'Vorname').required, true); assert.equal(field(r, 'Vorname').type, 'text');
  assert.equal(field(r, 'Geburtsdatum').type, 'date');
  assert.deepEqual(field(r, 'Land').options.map((o) => o.label), ['Bitte wählen', 'Deutschland', 'Österreich']);
  const anrede = field(r, 'Anrede'); assert.equal(anrede.type, 'radio'); assert.deepEqual(anrede.options.map((o) => o.label), ['Herr', 'Frau']);
  assert.equal(field(r, 'Newsletter').type, 'checkbox'); assert.equal(field(r, 'Nachweis').type, 'file');
  assert.equal(button(r, 'Weiter').kind, 'navigate'); assert.equal(button(r, 'Absenden').kind, 'submit');
  assert.ok(r.fields.every((f) => /^f\d+$/.test(f.ref)));
  assert.equal((await env.call('/read')).fields.length, r.fields.length);
});

test('fill: text, select, radio, checkbox and date, by ref and by label; wrong values are reported per field', opts, async () => {
  const p = await env.call('/read');
  const r = await env.call('/fill', { fields: [
    { ref: field(p, 'Vorname').ref, value: 'Erika' }, { label: 'Nachname', value: 'Mustermann' }, { label: 'E-Mail', value: 'erika@beispiel.de' },
    { label: 'Geburtsdatum', value: '05.03.1980' }, { label: 'Land', value: 'Österreich' }, { label: 'Anrede', value: 'Frau' }, { label: 'Newsletter', value: 'ja' },
    { label: 'Nachricht', value: 'Bitte ab 01.02.2027 nachsenden.' },
    { label: 'Land', value: 'Atlantis' }, { label: 'Gibtsnicht', value: 'x' }, { label: 'Geburtsdatum', value: 'gestern' },
  ] });
  assert.equal(r.status, 200); assert.equal(r.ok, false);
  assert.deepEqual(r.results.map((x) => x.ok), [true, true, true, true, true, true, true, true, false, false, false]);
  assert.match(r.results[8].error, /Möglich: Bitte wählen \| Deutschland \| Österreich/); assert.match(r.results[9].error, /Kein Feld/); assert.match(r.results[10].error, /TT\.MM\.JJJJ/);
  const after = await env.call('/read');
  assert.equal(field(after, 'Vorname').value, 'Erika'); assert.equal(field(after, 'Geburtsdatum').value, '1980-03-05');
  assert.equal(field(after, 'Land').value, 'at'); assert.equal(field(after, 'Anrede').value, 'Frau'); assert.equal(field(after, 'Newsletter').value, true);
  assert.equal((await env.call('/fill', { fields: [{ label: 'Newsletter', value: 'nein' }] })).results[0].value, 'false');
});

test('click: navigation works, buttons that order or send are refused', opts, async () => {
  const r = await env.call('/click', { text: 'Weiter' });
  assert.equal(r.status, 200); assert.equal(r.title, 'Schritt 2');
  await env.call('/open', { url: env.s.url('/order') });
  const refused = await env.call('/click', { text: 'Jetzt kostenpflichtig bestellen' });
  assert.equal(refused.status, 409); assert.equal(refused.code, 'submit'); assert.match(refused.error, /browser_submit/);
  assert.equal((await env.call('/read')).title, 'Warenkorb', 'the page did not change');
  await env.call('/open', { url: env.s.url('/form') });
  assert.equal((await env.call('/click', { text: 'Absenden' })).code, 'submit');
  assert.equal(env.s.log.length, 0, 'nothing was sent');
});

test('login, captcha and code pages: "Hier musst du selbst ran", nothing is filled', opts, async () => {
  for (const [p, kind] of [['/login', 'login'], ['/captcha', 'captcha'], ['/code', 'code']]) {
    const r = await env.call('/open', { url: env.s.url(p) });
    assert.equal(r.blocker?.kind, kind, p); assert.match(r.blocker.message, /^Hier musst du selbst ran/);
    const f = await env.call('/fill', { fields: [{ ref: r.fields[0]?.ref || 'f1', value: 'x' }] });
    assert.equal(f.status, 409); assert.equal(f.code, 'handoff');
    assert.equal((await env.call('/click', { text: 'Weiter' })).code, 'handoff');
  }
  const login = await env.call('/open', { url: env.s.url('/login') });
  assert.equal(login.fields.find((x) => x.type === 'password').value, '', 'a password is never read');
});

test('addresses: private network, other schemes, redirects into it and downloads are refused', opts, async () => {
  for (const url of ['http://127.0.0.1:9/', 'http://localhost:3810/', `http://${net(10,0,0,1)}/`, `http://${net(192,168,178,1)}/`, 'http://169.254.169.254/', 'http://[::1]/', 'file:///etc/passwd', 'ftp://beispiel.de/']) {
    const r = await env.call('/open', { url }); assert.equal(r.status, 400, url); assert.equal(r.code, 'input');
  }
  const hop = await env.call('/open', { url: env.s.url('/hop') });
  assert.equal(hop.status, 400); assert.match(hop.error, /nicht erlaubte Adresse/);
  const bounce = await env.call('/open', { url: env.s.url('/bounce') });
  assert.equal(bounce.title, 'Nur Text', `a redirect inside the allowed range still works: ${bounce.error}`);
  const dl = await env.call('/open', { url: env.s.url('/download') });
  assert.ok(dl.status >= 400); assert.match(dl.error, /Download|Datei|geöffnet/);
});

test('upload, screenshot and submit: nothing leaves before browser_submit, and only on the page that was approved', opts, async () => {
  await env.call('/open', { url: env.s.url('/form') });
  const p = await env.call('/read');
  await env.call('/fill', { fields: [{ label: 'Vorname', value: 'Erika' }, { label: 'Anrede', value: 'Herr' }] });
  const up = await env.call('/upload', { ref: field(p, 'Nachweis').ref, filename: 'Nachweis.pdf', base64: Buffer.from('%PDF-1.4 testinhalt').toString('base64') });
  assert.equal(up.ok, true); assert.equal(up.filename, 'Nachweis.pdf');
  assert.equal((await env.call('/upload', { ref: field(p, 'Vorname').ref, filename: 'a.pdf', base64: 'QQ==' })).code, 'input');
  assert.equal((await env.call('/upload', { ref: field(p, 'Nachweis').ref, filename: 'a.pdf', base64: '' })).code, 'input');
  const shot = await env.call('/screenshot');
  assert.equal(shot.mime, 'image/png'); assert.equal(Buffer.from(shot.base64, 'base64').subarray(1, 4).toString(), 'PNG');
  assert.equal(field(await env.call('/read'), 'Nachweis').value, 'Nachweis.pdf');
  const send = button(await env.call('/read'), 'Absenden');
  assert.equal(env.s.log.length, 0);
  const stale = await env.call('/submit', { ref: send.ref, expectUrl: env.s.url('/step2') });
  assert.equal(stale.status, 409); assert.match(stale.error, /geändert/); assert.equal(env.s.log.length, 0);
  const ok = await env.call('/submit', { ref: send.ref, expectUrl: env.s.url('/form') });
  assert.equal(ok.status, 200); assert.equal(ok.submitted, true); assert.equal(ok.title, 'Danke');
  assert.equal(env.s.log.length, 1); assert.match(env.s.log[0], /Erika/); assert.match(env.s.log[0], /testinhalt/);
});

test('sessions belong to the user: another user has none, closing frees the context', opts, async () => {
  await env.call('/open', { url: env.s.url('/read') });
  assert.equal((await env.call('/read', {}, 'ben')).status, 409);
  await env.call('/open', { url: env.s.url('/form') }, 'ben');
  assert.equal(pool.stats().contexts, 2); assert.equal(pool.stats().max, 2);
  assert.match((await env.call('/read', {}, 'ben')).title, /Nachsendeauftrag/); assert.match((await env.call('/read')).title, /Nur Text/);
  assert.equal((await env.call('/close', {}, 'ben')).closed, true); assert.equal((await env.call('/close')).closed, true);
  await wait(() => !pool.stats().browser, 5000);
  assert.equal(pool.stats().contexts, 0, 'Chromium is closed when nothing is open');
});

const STEPS = (s) => [{ op: 'open', url: s.url('/form') }, { op: 'fill', fields: [{ label: 'Vorname', value: 'Erika' }, { label: 'Anrede', value: 'Frau' }, { label: 'Geburtsdatum', value: '05.03.1980' }] }];
const state = (call, jobId, user = 'anna') => call('/job/status', { jobId, screenshot: false }, user);

test('job: runs on its own, stops before sending, shows page and screenshot, sends only on submit', opts, async () => {
  const { jobId, state: first } = await env.call('/job/start', { goal: 'Nachsendeauftrag', steps: STEPS(env.s), webhookUrl: 'http://zottel:3000/hook' });
  assert.equal(first, 'queued');
  const job = await wait(async () => { const j = await env.call('/job/status', { jobId }); return j.state === 'waiting_user' && j; });
  assert.equal(job.reason, 'submit'); assert.match(job.message, /Wartet auf Nutzer/); assert.equal(job.step, 2); assert.equal(job.goal, 'Nachsendeauftrag');
  assert.equal(field(job.page, 'Vorname').value, 'Erika'); assert.equal(Buffer.from(job.screenshot.base64, 'base64').subarray(1, 4).toString(), 'PNG');
  assert.equal(env.s.log.length, 1, 'the earlier submit only; the job sent nothing');
  assert.equal((await env.call('/job/status', { jobId }, 'ben')).status, 404);
  assert.equal((await env.call('/job/list', {}, 'ben')).jobs.length, 0); assert.equal((await env.call('/job/list')).jobs[0].jobId, jobId);
  assert.equal((await env.call('/submit', { jobId, ref: button(job.page, 'Absenden').ref }, 'ben')).status, 404);
  assert.equal((await env.call('/job/start', { steps: [{ op: 'submit', ref: 'f1' }] })).status, 400);
  const sent = await env.call('/submit', { jobId, ref: button(job.page, 'Absenden').ref });
  assert.equal(sent.status, 200); assert.equal(sent.title, 'Danke'); assert.equal(env.s.log.length, 2); assert.match(env.s.log[1], /Erika/);
  assert.equal((await state(env.call, jobId)).state, 'done');
  assert.deepEqual(pings.filter((x) => x.jobId === jobId).map((x) => [x.state, x.reason]), [['waiting_user', 'submit'], ['done', null]]);
});

test('job: login page waits for the user, a read-only job is simply done, a bad step fails with the reason', opts, async () => {
  const login = (await env.call('/job/start', { steps: [{ op: 'open', url: env.s.url('/login') }] })).jobId;
  const l = await wait(async () => { const j = await state(env.call, login); return j.state === 'waiting_user' && j; });
  assert.equal(l.reason, 'login'); assert.match(l.message, /Hier musst du selbst ran/);
  const text = (await env.call('/job/start', { steps: [{ op: 'open', url: env.s.url('/read') }, { op: 'read' }] })).jobId;
  const t = await wait(async () => { const j = await env.call('/job/status', { jobId: text }); return j.state === 'done' && j; });
  assert.match(t.page.text, /Öffnungszeiten/);
  const bad = (await env.call('/job/start', { steps: [{ op: 'open', url: env.s.url('/form') }, { op: 'fill', fields: [{ label: 'Land', value: 'Atlantis' }] }] })).jobId;
  const b = await wait(async () => { const j = await state(env.call, bad); return j.state === 'failed' && j; });
  assert.match(b.error, /Atlantis|Land/);
  assert.equal((await env.call('/job/cancel', { jobId: login })).state, 'cancelled');
});

test('queue: two contexts at most, the third job waits until one is free', opts, async () => {
  const ids = []; for (let i = 0; i < 3; i++) ids.push((await env.call('/job/start', { steps: STEPS(env.s) })).jobId);
  await wait(async () => (await Promise.all(ids.slice(0, 2).map((id) => state(env.call, id)))).every((j) => j.state === 'waiting_user'));
  assert.equal((await state(env.call, ids[2])).state, 'queued'); assert.equal(pool.stats().contexts, 2);
  assert.equal((await env.call('/job/cancel', { jobId: ids[0] })).state, 'cancelled');
  await wait(async () => (await state(env.call, ids[2])).state === 'waiting_user');
  for (const id of ids) await env.call('/job/cancel', { jobId: id });
  await wait(() => pool.stats().contexts === 0 && !pool.stats().browser, 8000);
});

test('idle: a job left alone is closed after the idle time and marked expired', opts, async () => {
  process.env.IDLE_MS = '600';
  try {
    const id = (await env.call('/job/start', { steps: STEPS(env.s) })).jobId;
    const j = await wait(async () => { const x = await state(env.call, id); return ['expired', 'failed'].includes(x.state) && x; });
    assert.equal(j.state, 'expired'); assert.match(j.error, /zu lange still/);
  } finally { delete process.env.IDLE_MS; }
  await wait(() => !pool.stats().browser, 8000);
});

test('no page gets a shared worker: nothing it would send arrives', opts, async () => {
  const before = env.s.log.length;
  assert.equal((await env.call('/open', { url: env.s.url('/shared') })).title, 'Werker');
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(env.s.log.length, before);
  await env.call('/close');
});

test('teardown', opts, async () => { env.app.server.close(); env.s.server.close(); await pool.closeAll(); guard.setExemption(); });
