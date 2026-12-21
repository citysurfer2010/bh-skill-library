'use strict';
/**
 * POST /api/external/documents: another app of the platform hands over a file for a user (Zottel: Gmail attachments). Auth: the act-as
 * secret (lib/app-caller.js), nothing else; the Bearer keys of routes/external.js do not open this route. The work is in lib/mail-intake.js.
 */
const express = require('express');
const { callerOf } = require('../lib/app-caller');
const mailIntake = require('../lib/mail-intake');

function buildRouter() {
  const r = express.Router();
  r.use((req, res, next) => { // the check comes before the large body is read
    try { req.appUser = callerOf(req); } catch (e) { return res.status(e.status || 401).json({ error: e.message }); }
    return next();
  });
  r.use(express.json({ limit: '30mb' }));
  r.post('/', async (req, res) => {
    try { const out = await mailIntake.ingest(req.appUser, req.body || {}); res.status(out.duplicate ? 200 : 201).json(out); }
    catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Das hat nicht geklappt' }); }
  });
  r.use((err, _req, res, _next) => res.status(err.status || 400).json({ error: err.type === 'entity.too.large' ? 'Die Anfrage ist zu groß' : 'Ungültige Anfrage' }));
  return r;
}

module.exports = { buildRouter };
