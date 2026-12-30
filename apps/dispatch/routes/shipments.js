'use strict';
/** The routes of routes/table.js for page and tools, and the ones only a signed-in admin in the browser gets. */
const express = require('express');
const { ROUTES } = require('./table');
const { sendError } = require('../lib/error-page');
const { callerOf } = require('../lib/app-caller');
const { requireRole } = require('../lib/auth');
const shipments = require('../lib/shipments');
const views = require('../lib/views');
const send = require('../lib/send');
const runs = require('../lib/runs');
const address = require('../lib/address');
const resolve = require('../lib/resolve');
const archive = require('../lib/archive');
const caseLink = require('../lib/case-link');
const receipt = require('../lib/receipt-entry');
const settings = require('../lib/settings');
const tracking = require('../lib/tracking');
const assignments = require('../lib/assignments');
const contactLinks = require('../lib/contact-links');
const credit = require('../lib/credit');
const files = require('../lib/files');
const letters = require('../lib/letters');
const rentNotice = require('../lib/rent-notice');
const { fail } = require('../lib/errors');

const admin = requireRole('admin');

/** Changes only from the own page. */
function sameOrigin(req, res, next) {
  if (req.method === 'GET') return next();
  const origin = req.get('origin');
  if (!origin) return process.env.NODE_ENV === 'production' ? sendError(req, res, { status: 403, message: 'Herkunft fehlt' }) : next();
  try { if (new URL(origin).host === req.get('host')) return next(); } catch { /* falls through */ }
  return sendError(req, res, { status: 403, message: 'Falsche Herkunft' });
}

/** Sending and everything around it: a person's click in the browser, never an app key or a tool call. */
function personOnly(req, res, next) {
  if (req.headers['x-act-as-secret'] !== undefined || req.headers.authorization !== undefined) return res.status(403).json({ error: 'Nur im Browser durch eine angemeldete Person, nicht für Apps oder Werkzeuge' });
  return next();
}

const wrap = (handler, userOf, creates = false) => async (req, res, next) => {
  try {
    const out = await handler(req, userOf(req), res);
    if (!res.headersSent) res.status(creates && !out.duplicate ? 201 : 200).json(out);
  } catch (e) {
    if (!e.status) return next(e);
    const extra = ['code', 'problems', 'missing_cents', 'balance_cents', 'total_cents'].filter((k) => e[k] !== undefined).map((k) => [k, e[k]]);
    res.status(e.status).json({ error: e.message, ...Object.fromEntries(extra) });
  }
};

function mount(router, guards, userOf) {
  for (const [method, path, tool, handler] of ROUTES) router[method](path, ...guards, wrap(handler, userOf, method === 'post' && ['create', 'letter'].includes(tool)));
  return router;
}

function fileRoute(req, _user, res) {
  const { attachments } = shipments.load(req.params.ref);
  const a = attachments.find((x) => x.id === Number(req.params.id));
  if (!a) throw fail('Datei nicht gefunden', 404);
  const bytes = files.read(a);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(a.name)}`, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(bytes);
}

const act = (fn) => async (req, user) => { await fn(req.params.ref, req.params.id, user, req.body); return views.detail(req.params.ref); };

const PERSON = [
  ['post', '/preview', (req, user) => send.preview(user, req.body)],
  ['post', '/send', (req, user) => send.start(user, req.body)],
  ['post', '/shipments/:ref/review', (req, user) => shipments.review(req.params.ref, req.body || {}, user)],
  ['post', '/shipments/:ref/check', (req, user) => address.check(req.params.ref, user)],
  ['post', '/shipments/:ref/deliveries/:id/lookup', act(resolve.lookup)],
  ['post', '/shipments/:ref/deliveries/:id/confirm', act(resolve.confirm)],
  ['post', '/shipments/:ref/deliveries/:id/release', act(resolve.release)],
  ['post', '/shipments/:ref/deliveries/:id/cancel', act(resolve.cancel)],
  ['post', '/shipments/:ref/archive', async (req, user) => { await archive.after(shipments.load(req.params.ref).s.number, user); return views.detail(req.params.ref); }],
  ['get', '/shipments/:ref/case', async (req, user) => { const c = await caseLink.state(req.params.ref, user); return c ? { ref: c.ref, title: c.title, status_label: c.status_label, can_mark: c.can_mark } : {}; }],
  ['post', '/shipments/:ref/case/sent', async (req, user) => { await caseLink.markSent(req.params.ref, user); return { ok: true }; }],
  ['post', '/shipments/:ref/receipt', async (req, user) => { await receipt.enter(shipments.load(req.params.ref).s.number, user, { asked: true }); return { ok: true }; }],
  ['get', '/shipments/:ref/contacts', (req, user) => contactLinks.of(shipments.load(req.params.ref).recipients, user)],
  ['get', '/letter-options', (_req, user) => letters.options(user)],
  ['post', '/letters/:ref/refresh', (req, user) => letters.refresh(req.params.ref, req.body || {}, user)],
  ['get', '/assignments', (_req, user) => assignments.options(user)],
  ['get', '/run', (req) => runs.status(req.query.id)],
  ['get', '/credit', (req, user) => credit.overview(user)],
  ['post', '/tracking', async () => ({ changed: (await tracking.refresh()).size })],
  ['get', '/shipments/:ref/attachments/:id/file', fileRoute],
  ['get', '/settings', () => settings.get()],
  ['put', '/settings', (req) => settings.save(req.body || {})],
];

/** For the page: signed-in admins. */
function buildRouter() {
  const guards = [admin, sameOrigin];
  const userOf = (req) => ({ email: req.user.email, name: req.user.name, role: 'admin', via: 'web' });
  const r = express.Router();
  for (const [method, path, handler] of PERSON) r[method](path, ...guards, personOnly, wrap(handler, userOf));
  return mount(r, guards, userOf);
}

/** For apps and tools: the act-as secret only. */
function buildExternalRouter() {
  const r = express.Router();
  r.use((req, res, next) => {
    try { req.caller = callerOf(req); } catch (e) { return res.status(e.status || 401).json({ error: e.message }); }
    return next();
  });
  for (const [method, path] of PERSON) r[method](path, (_req, res) => res.status(403).json({ error: 'Versenden und Freigaben gibt es nur im Browser durch eine angemeldete Person' }));
  // the one exception, no tool: the rent step reminder, which takes nothing but the key of a stage (lib/rent-notice.js)
  r.post('/rent-notices', wrap((req, user) => rentNotice.send(req.body || {}, user), (req) => req.caller));
  return mount(r, [], (req) => req.caller);
}

module.exports = { buildRouter, buildExternalRouter, PERSON };
