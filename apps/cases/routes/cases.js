'use strict';
/** The routes of routes/table.js with their guard: the same logic for the page and for apps and tools. */
const express = require('express');
const { ROUTES } = require('./table');
const { sendError } = require('../lib/error-page');
const { callerOf } = require('../lib/app-caller');
const types = require('../lib/types');
const { requireRole } = require('../lib/auth');

const admin = requireRole('admin');
/** Changes from the page only from its own origin. */
function sameOrigin(req, res, next) {
  if (req.method === 'GET') return next();
  const origin = req.get('origin');
  if (!origin) return process.env.NODE_ENV === 'production' ? sendError(req, res, { status: 403, message: 'Herkunft fehlt' }) : next();
  try { if (new URL(origin).host === req.get('host')) return next(); } catch { /* falls through */ }
  return sendError(req, res, { status: 403, message: 'Falsche Herkunft' });
}

const CREATES = new Set(['create', 'createSub']);
const wrap = (handler, userOf, creates = false) => async (req, res, next) => {
  try {
    const out = await handler(req, userOf(req));
    res.status(creates && !out.duplicate ? 201 : 200).json(out);
  } catch (e) {
    if (!e.status) return next(e);
    res.status(e.status).json({ error: e.message, ...(e.code ? { code: e.code } : {}), ...(e.open ? { open: e.open } : {}) });
  }
};

function mount(router, guards, userOf) {
  for (const [method, path, tool, handler] of ROUTES) router[method](path, ...guards, wrap(handler, userOf, CREATES.has(tool)));
  return router;
}

/** For the page: signed in admins. Settings (case types) exist only here. */
function buildRouter() {
  const r = mount(express.Router(), [admin, sameOrigin], (req) => ({ email: req.user.email, role: 'admin', via: 'web' }));
  r.put('/case-types/:key', admin, sameOrigin, wrap((req) => types.save(req.params.key, req.body), (req) => req.user));
  return r;
}

/** For apps and tools: the act-as secret only. */
function buildExternalRouter() {
  const r = express.Router();
  r.use((req, res, next) => {
    try { req.caller = callerOf(req); } catch (e) { return res.status(e.status || 401).json({ error: e.message }); }
    return next();
  });
  return mount(r, [], (req) => req.caller);
}

module.exports = { buildRouter, buildExternalRouter };
