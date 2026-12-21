'use strict';
/**
 * /api/contacts, /api/links, /api/suggestions for the page (admins only, same origin for changes) and
 * /api/external/contacts for the other apps of the platform acting for a user (DMS, finance, Zottel).
 */
const express = require('express');
const contacts = require('../lib/contacts');
const suggestions = require('../lib/suggestions');
const { requireRole } = require('../lib/auth');
const { callerOf } = require('../lib/app-caller');

function sameOrigin(req, res, next) {
  if (req.method === 'GET') return next();
  const origin = req.get('origin');
  if (!origin) return process.env.NODE_ENV === 'production' ? res.status(403).json({ error: 'Herkunft fehlt' }) : next();
  try { if (new URL(origin).host === req.get('host')) return next(); } catch { /* falls through */ }
  return res.status(403).json({ error: 'Falsche Herkunft' });
}
const wrap = (fn) => async (req, res) => {
  try { const out = await fn(req, res); if (!res.headersSent) res.json(out); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};
const meta = () => ({ roles: contacts.ROLES, relations: Object.fromEntries(Object.entries(contacts.RELATIONS).map(([k, v]) => [k, v[0]])) });

function shared(r, by) {
  r.get('/contacts', wrap((req) => ({ ...contacts.list({ q: req.query.q, type: req.query.type, role: req.query.role, archived: req.query.archived === '1' }), ...meta() })));
  r.get('/contacts/match', wrap((req) => ({ contact: contacts.match({ name: req.query.name, iban: req.query.iban }) })));
  r.get('/contacts/:ref', wrap((req) => { const c = contacts.get(req.params.ref); if (!c) throw Object.assign(new Error('Kontakt nicht gefunden'), { status: 404 }); return c; }));
  r.post('/contacts', wrap((req, res) => { res.status(201); return contacts.create(req.body || {}, by(req)); }));
}

function buildRouter() {
  const r = express.Router();
  r.use(['/contacts', '/links', '/suggestions', '/contact-meta'], sameOrigin, requireRole('admin'));
  r.get('/contact-meta', (_req, res) => res.json(meta()));
  shared(r, (req) => req.user.email);
  r.patch('/contacts/:ref', wrap((req) => contacts.update(contacts.get(req.params.ref)?.id ?? 0, req.body || {})));
  r.post('/contacts/:ref/links', wrap((req) => contacts.link(contacts.get(req.params.ref)?.id ?? 0, req.body?.other, req.body?.relation, req.body?.note)));
  r.delete('/links/:id', wrap((req) => ({ removed: contacts.unlink(req.params.id) })));
  r.get('/suggestions', wrap((req) => ({ items: suggestions.list(req.query.status || 'open') })));
  r.post('/suggestions/refresh', wrap((req) => suggestions.refresh(req.user)));
  r.post('/suggestions/:id/accept', wrap((req) => suggestions.accept(req.params.id, req.body || {}, req.user.email)));
  r.post('/suggestions/:id/dismiss', wrap((req) => ({ dismissed: suggestions.dismiss(req.params.id) })));
  return r;
}

/** Other apps: search, read, match and create (e.g. a new creditor from the DMS). */
function buildExternalRouter() {
  const r = express.Router();
  r.use('/contacts', (req, res, next) => {
    try { const u = callerOf(req); if (!u) return res.status(401).json({ error: 'Nur für Apps der Plattform' }); req.caller = u; return next(); } catch (e) { return res.status(e.status).json({ error: e.message }); }
  });
  shared(r, (req) => req.caller.email);
  return r;
}

module.exports = { buildRouter, buildExternalRouter, sameOrigin };
