'use strict';
/**
 * Background jobs: a list of steps runs on its own context once a slot is free, with nobody connected. The job stops
 * before anything is sent ("waiting_user", reason submit), at a login, captcha or code ("waiting_user", reason
 * login|captcha|code) and keeps its page open for the idle time. Sending is a separate call (submit) that only a caller
 * with the person's approval makes. Every user sees only their own jobs.
 */
const crypto = require('crypto');
const guard = require('./guard');
const actions = require('./actions');
const webhook = require('./webhook');
const { Fail } = require('./errors');

const OPS = new Set(['open', 'fill', 'click', 'upload', 'read', 'screenshot']);
const MAX_STEPS = 30;
const MAX_ACTIVE_PER_USER = 10;
const RESULT_DAYS = 7;
const PINGED = new Set(['waiting_user', 'done', 'failed', 'cancelled', 'expired']);
const REASONS = { submit: 'Die Seite ist ausgefüllt und wartet auf die Freigabe zum Absenden.', login: 'Hier musst du selbst ran: Anmeldung.', captcha: 'Hier musst du selbst ran: Sicherheitsabfrage (Captcha).', code: 'Hier musst du selbst ran: Code (SMS, TAN oder Authenticator).' };
const keyOf = (id) => `j:${id}`;
const parse = (t) => { try { return JSON.parse(t); } catch { return null; } };
const iso = (ms) => new Date(ms).toISOString();

function createJobs({ db, pool }) {
  const cancelled = new Set();
  let stopped = false; // on shutdown: the database closes, nothing is written any more
  /** Every state change goes through here, so the ping never gets forgotten. */
  const set = (id, patch) => {
    if (stopped) return;
    db.update(id, patch);
    if (patch.state && PINGED.has(patch.state)) { const row = db.byId(id); webhook.ping(row?.webhook, { jobId: id, user: row?.user, state: patch.state, reason: patch.reason || null }); }
  };

  async function validate(steps) {
    if (!Array.isArray(steps) || !steps.length) throw new Fail('input', 'steps fehlt: eine Liste aus Schritten.');
    if (steps.length > MAX_STEPS) throw new Fail('input', `Höchstens ${MAX_STEPS} Schritte.`);
    let bytes = 0;
    for (const [i, s] of steps.entries()) {
      const n = `Schritt ${i + 1}`;
      if (!s || !OPS.has(s.op)) throw new Fail('input', s?.op === 'submit' ? `${n}: Absenden ist kein Schritt. Der Auftrag hält davor an, abgeschickt wird mit browser_submit.` : `${n}: op muss open, fill, click, upload, read oder screenshot sein.`);
      if (s.op === 'open') { const c = await guard.check(s.url); if (!c.ok) throw new Fail('input', `${n}: ${c.error}`); }
      if (s.op === 'fill' && (!Array.isArray(s.fields) || !s.fields.length)) throw new Fail('input', `${n}: fields fehlt.`);
      if (s.op === 'click' && !s.ref && !s.text) throw new Fail('input', `${n}: ref oder text fehlt.`);
      if (s.op === 'upload') { if (!s.ref) throw new Fail('input', `${n}: ref fehlt.`); bytes += String(s.base64 || '').length; }
    }
    if (bytes > 20 * 1024 * 1024) throw new Fail('input', 'Die Dateien sind zusammen zu groß (höchstens 15 MB).');
  }

  async function start(user, { steps, goal, webhookUrl }) {
    await validate(steps);
    const hook = webhookUrl ? webhook.accept(webhookUrl) : null;
    if (db.activeCount(user) >= MAX_ACTIVE_PER_USER) throw new Fail('busy', `Es laufen schon ${MAX_ACTIVE_PER_USER} Aufträge. Bitte erst welche abbrechen oder abwarten.`);
    const id = crypto.randomBytes(8).toString('hex');
    db.create(id, user, goal ? String(goal).slice(0, 500) : null, steps, hook);
    setImmediate(safePump);
    return { jobId: id, state: 'queued' };
  }

  let pumping = false;
  async function pump() {
    if (pumping || stopped) return; pumping = true;
    try {
      for (;;) {
        if (stopped) return;
        const job = db.nextQueued(); if (!job) return;
        const h = await pool.tryAcquire(keyOf(job.id), job.user).catch(() => null);
        if (!h) return; // no free context: the pool calls pump again when one is free
        if (stopped) { await pool.close(keyOf(job.id), 'shutdown'); return; } // acquired while shutting down
        set(job.id, { state: 'running' });
        h.onClose = (reason) => {
          const row = db.byId(job.id);
          if (row && ['queued', 'running', 'waiting_user'].includes(row.state)) set(job.id, { state: reason === 'idle' ? 'expired' : 'cancelled', reason: null, finished_at: Date.now(), error: reason === 'idle' ? 'Der Auftrag stand zu lange still, die Seite wurde geschlossen.' : null });
        };
        run(job, h).catch((e) => set(job.id, { state: 'failed', error: String(e.message).slice(0, 500), finished_at: Date.now() }));
      }
    } finally { pumping = false; }
  }
  const safePump = () => pump().catch((e) => console.error(`[bh-browser] ${e.message}`));
  pool.onFree(safePump);

  const label = (s) => ({ open: `Seite öffnen: ${s.url}`, fill: `${(s.fields || []).length} Felder ausfüllen`, click: `Klick auf ${s.text || s.ref}`, upload: `Datei hochladen: ${s.filename || ''}`, read: 'Seite lesen', screenshot: 'Bildschirmfoto' }[s.op]);
  const shotOf = async (h) => { const s = await h.run(() => actions.screenshot(h)).catch(() => null); return s ? Buffer.from(s.base64, 'base64') : null; };
  const park = async (job, h, snap, reason) => set(job.id, { state: 'waiting_user', reason, page: JSON.stringify(snap), screenshot: await shotOf(h), error: null });
  async function finish(job, h, snap) {
    set(job.id, { state: 'done', reason: null, page: JSON.stringify(snap), screenshot: await shotOf(h), finished_at: Date.now() });
    await pool.close(keyOf(job.id), 'done');
  }

  const step = (h, s) => ({
    open: () => actions.open(h, s.url), read: () => actions.read(h), screenshot: () => actions.screenshot(h).then(() => null),
    fill: () => actions.fill(h, s.fields).then((r) => { if (!r.ok) throw new Fail('input', `Felder nicht ausgefüllt: ${r.results.filter((x) => !x.ok).map((x) => `${x.label || x.ref}: ${x.error}`).join('; ')}`); return null; }),
    click: () => actions.click(h, { ref: s.ref, text: s.text }),
    upload: () => actions.upload(h, { ref: s.ref, filename: s.filename, base64: s.base64 }).then(() => null),
  }[s.op]());

  async function run(job, h) {
    const steps = parse(job.steps) || []; let snap = null;
    try {
      for (let i = 0; i < steps.length; i++) {
        if (stopped || cancelled.has(job.id)) return undefined;
        const s = steps[i];
        db.update(job.id, { step_index: i, last_step: label(s) });
        const out = await h.run(() => step(h, s));
        if (out?.title !== undefined) snap = out;
        if (snap?.blocker) return await park(job, h, snap, snap.blocker.kind);
      }
      db.update(job.id, { step_index: steps.length, last_step: 'Fertig bis zum Absenden', steps: JSON.stringify(steps.map((s) => ({ ...s, base64: undefined }))) });
      snap = await h.run(() => actions.snapshot(h));
      if (snap.blocker) return await park(job, h, snap, snap.blocker.kind);
      if (snap.buttons.some((b) => b.kind === 'submit') || snap.fields.length > 0) return await park(job, h, snap, 'submit');
      return await finish(job, h, snap);
    } catch (e) {
      if (cancelled.has(job.id)) return undefined;
      if (e.code === 'handoff') { snap = await h.run(() => actions.snapshot(h)).catch(() => ({})); return await park(job, h, snap, snap?.blocker?.kind || 'login'); }
      set(job.id, { state: 'failed', reason: null, error: String(e.message).slice(0, 500), finished_at: Date.now() });
      await pool.close(keyOf(job.id), 'failed');
      return undefined;
    }
  }

  function view(row, withShot) {
    const page = parse(row.page);
    return {
      jobId: row.id, state: row.state, ...(row.reason ? { reason: row.reason } : {}),
      ...(row.state === 'waiting_user' ? { message: `Wartet auf Nutzer: ${REASONS[row.reason] || ''}` } : {}),
      goal: row.goal, step: row.step_index, steps: (parse(row.steps) || []).length, lastStep: row.last_step, ...(row.error ? { error: row.error } : {}),
      ...(page ? { page } : {}), ...(withShot && row.screenshot ? { screenshot: { mime: 'image/png', base64: Buffer.from(row.screenshot).toString('base64') } } : {}),
      createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
    };
  }
  const own = (user, id) => { const row = db.get(user, String(id || '')); if (!row) throw new Fail('notfound', 'Diesen Auftrag gibt es nicht.'); return row; };
  const status = (user, id, withShot = true) => view(own(user, id), withShot);
  const list = (user) => db.list(user).map((r) => ({ jobId: r.id, goal: r.goal, state: r.state, ...(r.reason ? { reason: r.reason } : {}), lastStep: r.last_step, updatedAt: iso(r.updated_at) }));

  async function cancel(user, id) {
    const row = own(user, id);
    if (!['queued', 'running', 'waiting_user'].includes(row.state)) return view(row, false);
    cancelled.add(row.id);
    set(row.id, { state: 'cancelled', reason: null, finished_at: Date.now(), steps: JSON.stringify((parse(row.steps) || []).map((s) => ({ ...s, base64: undefined }))) });
    await pool.close(keyOf(row.id), 'cancelled');
    setTimeout(() => cancelled.delete(row.id), 60_000).unref?.();
    return view(own(user, id), false);
  }

  /** Sends the page of a job. Only with the explicit approval of the person; the job must be waiting for exactly that. */
  async function submit(user, id, args) {
    const row = own(user, id);
    if (row.state !== 'waiting_user' || row.reason !== 'submit') throw new Fail('state', row.state === 'waiting_user' ? 'Der Auftrag wartet auf den Nutzer, nicht aufs Absenden.' : `Der Auftrag ist nicht bereit zum Absenden (${row.state}).`);
    const h = pool.existing(keyOf(row.id)); if (!h) throw new Fail('state', 'Die Seite ist nicht mehr offen. Nichts wurde abgeschickt.');
    const snap = await h.run(() => actions.submit(h, args));
    set(row.id, { state: 'done', reason: null, page: JSON.stringify(snap), finished_at: Date.now(), last_step: 'Abgeschickt' });
    await pool.close(keyOf(row.id), 'done');
    return snap;
  }

  return { start, status, list, cancel, submit, stop: () => { stopped = true; }, pump: safePump, cleanup: () => db.purgeOlderThan(RESULT_DAYS), RESULT_DAYS };
}

module.exports = { createJobs, OPS, MAX_STEPS };
