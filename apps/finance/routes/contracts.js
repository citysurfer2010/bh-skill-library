'use strict';
/**
 * /api/contracts (21.12.2026): list, one contract with its bookings, create, change, assign bookings again, move a booking.
 * /api/contract-partners: contacts of the contacts app to pick the partner. Finance rights and same origin (server.js).
 */
const express = require('express');
const contracts = require('../lib/contracts');
const contactsClient = require('../lib/contacts-client');

const wrap = (fn) => async (req, res) => {
  try { const out = await fn(req, res); if (!res.headersSent) res.json(out); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};
const meta = () => ({ kinds: contracts.KINDS, intervals: Object.fromEntries(Object.entries(contracts.INTERVALS).map(([k, v]) => [k, v[0]])), statuses: contracts.STATUS });

/** The partner's name and other spellings travel with the contract, so assigning bookings needs no call. */
async function withPartner(body, user) {
  if (!body.partner) return body;
  const c = await contactsClient.get(user, body.partner);
  return { ...body, partner: c.number, partner_name: c.name, partner_terms: c.aliases || '' };
}

function buildRouter() {
  const r = express.Router();
  r.get('/contracts', wrap((req) => ({ ...contracts.list(req.query.view), ...meta() })));
  r.get('/contracts/:ref', wrap((req) => { const c = contracts.get(req.params.ref); if (!c) throw Object.assign(new Error('Vertrag nicht gefunden'), { status: 404 }); return c; }));
  r.post('/contracts', wrap(async (req, res) => { const c = contracts.create(await withPartner(req.body || {}, req.user), req.user.email); res.status(201); return c; }));
  r.patch('/contracts/:ref', wrap(async (req) => contracts.update(req.params.ref, await withPartner(req.body || {}, req.user))));
  r.post('/contracts/:ref/assign', wrap((req) => { const c = contracts.get(req.params.ref); if (!c) throw Object.assign(new Error('Vertrag nicht gefunden'), { status: 404 }); return { assigned: contracts.assign(c.id), contract: contracts.get(c.id) }; }));
  r.put('/contract-transactions/:id', wrap((req) => ({ ok: contracts.setTransaction(req.params.id, req.body?.contract || null) })));
  r.get('/contract-partners', wrap(async (req) => ({ items: await contactsClient.partners(req.user, req.query.q || '') })));
  return r;
}

module.exports = { buildRouter, withPartner };
