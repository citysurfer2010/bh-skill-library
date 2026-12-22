'use strict';
/**
 * /api/portals, /api/units, /api/status, /api/log: the signed-in person's own entries. Password and note leave the
 * server only through POST /api/portals/:id/reveal, which is logged.
 */
const express = require('express');
const portals = require('../lib/portals');
const input = require('../lib/portal-input');
const units = require('../lib/units');
const vault = require('../lib/vault');
const sealing = require('../lib/seal');
const attempts = require('../lib/attempts');
const releases = require('../lib/releases');
const usage = require('../lib/usage-log');
const { wrap } = require('../lib/reply');

function sameOrigin(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const origin = req.get('origin');
  if (!origin) return process.env.NODE_ENV === 'production' ? res.status(403).json({ error: 'Herkunft fehlt' }) : next();
  try { if (new URL(origin).host === req.get('host')) return next(); } catch { /* falls through */ }
  return res.status(403).json({ error: 'Falsche Herkunft' });
}

function reveal(req) {
  const me = req.user.email;
  const field = req.body?.field === 'note' ? 'note' : 'password';
  const copy = req.body?.copy === true;
  const entry = portals.row(me, req.params.id);
  const note = (result, code) => usage.add(entry, { actor: me, purpose: copy ? 'Kopieren' : 'Anzeigen', action: `${copy ? 'copy' : 'show'}_${field}`, result, code });
  try {
    const stored = entry[`secret_${field}`];
    const value = stored ? vault.decrypt(entry, field, stored) : '';
    note('ok', 'ok');
    return { value };
  } catch (e) { note('denied', e.known ? e.code : 'internal'); throw e; }
}

function buildRouter() {
  const r = express.Router();
  r.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  r.use(sameOrigin);
  r.get('/status', (_req, res) => res.json({ vault: vault.ready(), browser: sealing.ready() }));
  r.get('/units', wrap(async (req) => { const items = await units.unitsFor(req.user); return { available: !!items, items: items || [] }; }));
  r.get('/log', (req, res) => res.json({ items: usage.list(req.user.email) }));
  r.get('/portals', (req, res) => res.json({ items: portals.list(req.user.email) }));
  r.get('/portals/:id', wrap((req) => portals.get(req.user.email, req.params.id)));
  r.post('/portals', wrap(async (req, res) => {
    const data = input.parse(req.body, { creating: true });
    if (!vault.ready()) vault.encrypt({}, 'password', ''); // throws the message about the missing key
    const out = portals.create(req.user.email, data, await units.chosen(req.user, data.units));
    res.status(201);
    return out;
  }));
  r.put('/portals/:id', wrap(async (req) => {
    const stored = portals.get(req.user.email, req.params.id).units;
    const data = input.parse(req.body, { creating: false });
    if (!vault.ready()) vault.encrypt({}, 'password', '');
    return portals.update(req.user.email, req.params.id, data, await units.chosen(req.user, data.units, stored));
  }));
  r.delete('/portals/:id', wrap((req) => {
    const gone = portals.remove(req.user.email, req.params.id);
    usage.add(gone, { actor: req.user.email, action: 'delete', result: 'ok', code: 'ok' });
    return { ok: true };
  }));
  r.post('/portals/:id/reveal', wrap(reveal));
  r.post('/portals/:id/unlock', wrap((req) => {
    const entry = portals.row(req.user.email, req.params.id);
    const password = vault.decrypt(entry, 'password', entry.secret_password);
    attempts.unlock(portals.account(entry), vault.fingerprint('password', password));
    usage.add(entry, { actor: req.user.email, purpose: 'Geprüft, erneut erlauben', action: 'unlock', result: 'ok', code: 'ok' });
    return portals.get(req.user.email, entry.id);
  }));
  // The owner's click only: there is no such route under /api/external.
  r.post('/portals/:id/allow-login', wrap((req) => {
    const entry = portals.row(req.user.email, req.params.id);
    if (!portals.isBank(entry)) throw vault.fail('not_a_bank', 'Nur bei „Bank (nur ansehen)“ wird jede Anmeldung einzeln erlaubt.', 409);
    releases.allow(entry.id);
    usage.add(entry, { actor: req.user.email, purpose: 'Eine Anmeldung erlauben', action: 'allow_login', result: 'ok', code: 'ok' });
    return portals.get(req.user.email, entry.id);
  }));
  r.post('/portals/:id/allow-host', wrap((req) => {
    const host = String(req.body?.host || '');
    const entry = portals.allowHost(req.user.email, req.params.id, host);
    usage.add(entry, { actor: req.user.email, purpose: host, action: 'allow_host', result: 'ok', code: 'ok' });
    return portals.get(req.user.email, entry.id);
  }));
  return r;
}

module.exports = { buildRouter, sameOrigin };
