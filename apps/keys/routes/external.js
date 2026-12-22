'use strict';
/**
 * /api/external/portals: other apps of the platform, acting for a user (lib/app-caller.js). The list is metadata only
 * (name, host, flats, provider, automatic): never user name, password or note. Login answers { state, session }: the
 * session opens the signed-in portal for reading (browser_read, browser_download). A bank entry may answer
 * awaiting_approval with an attempt id; the same app asks GET .../login/:attempt until the state changes. A bank entry
 * is signed in only after its owner released that one sign-in in the web app.
 */
const express = require('express');
const { callerOf } = require('../lib/app-caller');
const portals = require('../lib/portals');
const { login, status } = require('../lib/login');
const { wrap } = require('../lib/reply');
const usage = require('../lib/usage-log');

const meta = (p) => ({ id: p.id, name: p.name, host: p.host, units: p.units, provider: p.provider, auto: p.auto, bank: p.bank });

function buildRouter() {
  const r = express.Router();
  r.use((req, res, next) => { // the check comes before the body is read
    res.set('Cache-Control', 'no-store');
    try { req.caller = callerOf(req); } catch (e) { return res.status(e.status || 401).json({ error: e.message }); }
    return next();
  });
  r.use(express.json({ limit: '4kb' }));
  r.get('/portals', (req, res) => res.json({ items: portals.list(req.caller.email).map(meta) }));
  r.post('/portals/:id/login', wrap((req) => {
    const purpose = usage.text(typeof req.body?.purpose === 'string' ? req.body.purpose : '', 200);
    if (!purpose) throw Object.assign(new Error('purpose fehlt'), { status: 400, code: 'invalid_input', known: true });
    return login(req.caller, req.params.id, purpose);
  }));
  r.get('/portals/:id/login/:attempt', wrap((req) => status(req.caller, req.params.id, req.params.attempt)));
  return r;
}

module.exports = { buildRouter };
