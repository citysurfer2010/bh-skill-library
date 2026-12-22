'use strict';
/**
 * /api/contacts, /api/links, /api/suggestions for the page (admins only, same origin for changes) and
 * /api/external/contacts for the other apps of the platform acting for a user (DMS, finance, Zottel).
 */
const express = require('express');
const contacts = require('../lib/contacts');
const addresses = require('../lib/addresses');
const { fail } = require('../lib/errors');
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
  try { const out = await fn(req, res); if (!res.headersSent) res.json(out); } catch (e) { res.status(e.status || 500).json({ error: e.message, ...(e.field && { field: e.field }), ...(e.reason && { reason: e.reason }) }); }
};
const meta = () => ({ roles: contacts.ROLES, addressKinds: addresses.KINDS, relations: Object.fromEntries(Object.entries(contacts.RELATIONS).map(([k, v]) => [k, v[0]])) });

const found = (req) => { const c = contacts.get(req.params.ref); if (!c) throw fail('Kontakt nicht gefunden', 404); return c; };
/** Address writes answer with the whole contact, so the caller sees what is current now. */
const addressWrite = (fn) => wrap((req) => { const { id } = found(req); fn(id, req.body || {}, req.params.id); return contacts.get(id); });

function shared(r, by) {
  r.get('/contacts', wrap((req) => ({ ...contacts.list({ q: req.query.q, type: req.query.type, role: req.query.role, archived: req.query.archived === '1' }), ...meta() })));
  r.get('/contacts/match', wrap((req) => ({ contact: contacts.match({ name: req.query.name, iban: req.query.iban }) })));
  r.get('/contacts/:ref', wrap(found));
  r.get('/contacts/:ref/addresses', wrap((req) => ({ items: found(req).addresses, today: addresses.today(), kinds: addresses.KINDS })));
  r.post('/contacts/:ref/addresses', wrap((req, res) => {
    // other apps cannot be asked back: without a choice a backdated address is a move
    const body = req.caller ? { ...req.body, entry: req.body?.entry || 'move' } : req.body || {};
    const { id } = found(req); addresses.add(id, body); res.status(201); return contacts.get(id);
  }));
  r.post('/contacts', wrap((req, res) => { res.status(201); return contacts.create(req.body || {}, by(req)); }));
}

function buildRouter() {
  const r = express.Router();
  r.use(['/contacts', '/links', '/suggestions', '/contact-meta'], sameOrigin, requireRole('admin'));
  r.get('/contact-meta', (_req, res) => res.json(meta()));
  shared(r, (req) => req.user.email);
  r.patch('/contacts/:ref', wrap((req) => contacts.update(contacts.get(req.params.ref)?.id ?? 0, req.body || {})));
  r.patch('/contacts/:ref/addresses/:id', addressWrite((id, body, a) => addresses.correct(id, a, body)));
  r.post('/contacts/:ref/addresses/:id/end', addressWrite((id, body, a) => addresses.end(id, a, body)));
  r.delete('/contacts/:ref/addresses/:id', addressWrite((id, _body, a) => addresses.remove(id, a)));
  r.post('/contacts/:ref/links', wrap((req) => contacts.link(contacts.get(req.params.ref)?.id ?? 0, req.body?.other, req.body?.relation, req.body?.note)));
  r.delete('/links/:id', wrap((req) => ({ removed: contacts.unlink(req.params.id) })));
  r.get('/suggestions', wrap((req) => ({ items: suggestions.list(req.query.status || 'open') })));
  r.post('/suggestions/refresh', wrap((req) => suggestions.refresh(req.user)));
  r.post('/suggestions/:id/accept', wrap((req) => suggestions.accept(req.params.id, req.body || {}, req.user.email)));
  r.post('/suggestions/:id/dismiss', wrap((req) => ({ dismissed: suggestions.dismiss(req.params.id) })));
  return r;
}

/** Other apps: search, read, match and create (e.g. a new creditor from the DMS), read addresses and add a new one. */
function buildExternalRouter() {
  const r = express.Router();
  r.use('/contacts', (req, res, next) => {
    try { const u = callerOf(req); if (!u) return res.status(401).json({ error: 'Nur für Apps der Plattform' }); req.caller = u; return next(); } catch (e) { return res.status(e.status).json({ error: e.message }); }
  });
  shared(r, (req) => req.caller.email);
  return r;
}

module.exports = { buildRouter, buildExternalRouter, sameOrigin };
