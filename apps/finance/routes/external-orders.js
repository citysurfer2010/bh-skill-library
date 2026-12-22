'use strict';
/**
 * Below /api/external/payments, only for apps of the platform acting for a user (BH Vorgänge): bookings and accounts for
 * costs, and the payment order of a case with its QR code. Never moves money.
 */
const express = require('express');
const orders = require('../lib/case-orders');
const epc = require('../lib/epc');
const suggest = require('../lib/case-suggest');
const qr = require('../lib/qr-svg');
const { view } = require('./payments');

const wrap = (fn) => (req, res) => {
  try { return fn(req, res); } catch (e) { return res.status(e.status || 500).json({ error: e.status ? e.message : 'Das hat nicht geklappt' }); }
};
const shown = (p) => ({ ...view(p), warnings: orders.warnings(p) });
/** An API key with the scope "payments" hands over invoices, it does not reach bookings or orders. */
const appOnly = (req, res, next) => (req.headers['x-act-as-secret'] ? next() : res.status(403).json({ error: 'Nur für Apps der Plattform' }));

function buildRouter() {
  const r = express.Router();
  r.use(['/bookings', '/accounts', '/orders', '/suggestions', '/order-accounts'], appOnly);
  r.get('/order-accounts', wrap((req, res) => res.json(orders.accountsOf(req.query.ids))));
  r.post('/orders/:id/account', wrap((req, res) => res.json(shown(orders.setAccount(req.params.id, (req.body || {}).paid_from)))));
  r.get('/suggestions', wrap((req, res) => res.json(suggest.suggestions(req.query))));
  r.post('/orders/:id/attach', wrap((req, res) => res.json(shown(orders.attach(req.params.id, (req.body || {}).source_ref, (req.body || {}).unit_hint)))));
  r.post('/orders/:id/detach', wrap((req, res) => res.json(shown(orders.detach(req.params.id)))));
  r.get('/accounts', wrap((_req, res) => res.json(orders.accounts())));
  r.get('/bookings', wrap((req, res) => res.json(orders.bookings(req.query))));
  r.get('/bookings/:id', wrap((req, res) => res.json(orders.booking(req.params.id))));
  r.post('/orders', wrap((req, res) => {
    const out = orders.create(req.body || {}, req.apiUserId);
    res.status(out.duplicate ? 200 : 201).json({ ...shown(out.order), duplicate: out.duplicate });
  }));
  // another person's private case: the order is not there for this one
  r.use('/orders/:id', (req, res, next) => {
    const p = require('../lib/payments').get(req.params.id);
    return p && !require('../lib/payments').visible(p, req.apiUserId) ? res.status(404).json({ error: 'Zahlung nicht gefunden' }) : next();
  });
  r.post('/orders/:id/confirm', wrap((req, res) => res.json(shown(orders.setConfirmed(req.params.id, !!(req.body || {}).confirmed)))));
  r.post('/orders/:id/private', wrap((req, res) => res.json(shown(orders.setPrivate(req.params.id, (req.body || {}).email)))));
  r.get('/orders/:id', wrap((req, res) => res.json(shown(orders.get(req.params.id)))));
  r.patch('/orders/:id', wrap((req, res) => res.json(shown(orders.change(req.params.id, req.body || {})))));
  r.post('/orders/:id/status', wrap((req, res) => res.json(shown(orders.setStatus(req.params.id, req.body || {}, req.apiUserId)))));
  r.get('/orders/:id/qr.svg', wrap((req, res) => {
    const p = orders.get(req.params.id);
    const text = p.status === 'open' && epc.payload(p);
    if (!text) return res.status(409).json({ error: p.status !== 'open' ? 'Diese Zahlung ist nicht mehr offen' : `Für den QR-Code fehlt: ${epc.missing(p).join(', ')}` });
    res.set({ 'content-type': 'image/svg+xml', 'cache-control': 'private, no-store' });
    return res.send(qr.svg(text, `QR-Code zum Bezahlen an ${p.payee}`));
  }));
  return r;
}

module.exports = { buildRouter };
