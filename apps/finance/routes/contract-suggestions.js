'use strict';
/**
 * /api/contracts/suggestions (26.12.11): contracts found in bank bookings and tax returns. Same rights as /api/contracts
 * (server.js), registered BEFORE /contracts/:ref. Creating only on approval (apply).
 */
const express = require('express');
const suggest = require('../lib/contract-suggest');
const tax = require('../lib/contract-tax');
const { apply } = require('../lib/contract-apply');
const { withPartner } = require('./contracts');

const wrap = (fn) => async (req, res) => {
  try { const out = await fn(req, res); if (!res.headersSent) res.json(out); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};
const keysOf = (req) => (Array.isArray(req.body?.keys) ? req.body.keys.map(String).slice(0, 200) : []);

function buildRouter() {
  const r = express.Router();
  r.get('/contracts/suggestions', wrap((req) => suggest.list({ persons: req.query.persons === '1' })));
  r.post('/contracts/suggestions/apply', wrap((req) => apply(keysOf(req), req.user, withPartner)));
  r.post('/contracts/suggestions/dismiss', wrap((req) => ({ dismissed: suggest.dismiss(keysOf(req), req.user.email) })));
  r.post('/contracts/suggestions/tax', wrap(async (req) => ({ ...(await tax.readReturn(req.body || {}, req.user, { force: req.body?.force === true })), ...suggest.list({}) })));
  return r;
}

module.exports = { buildRouter };
