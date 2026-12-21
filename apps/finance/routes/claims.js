'use strict';
/**
 * Invoice kinds and claims (21.12.2026), under /api with sameOrigin + requireFinance in front:
 *   GET  /invoice-kinds                       kinds with their targets (Krankenkasse → PKV, Beihilfe)
 *   GET  /claims?kind=medical&view=todo       invoices of a kind: todo | waiting | done | all, with counts
 *   PATCH /claims/:paymentId/:target          status, submitted_on, reference, refund_cents, refund_on, note
 *   GET/POST /claim-people, PATCH/DELETE /claim-people/:id   people with their share per target
 */
const express = require('express');
const kinds = require('../lib/invoice-kinds');
const claims = require('../lib/claims');

const send = (res, fn) => { try { return res.json(fn()); } catch (e) { return res.status(e.status || 500).json({ error: e.status ? e.message : 'Das hat nicht geklappt' }); } };

function buildRouter() {
  const r = express.Router();
  // With the number of invoices that still have something to hand in, for the sidebar.
  r.get('/invoice-kinds', (_req, res) => res.json({ kinds: kinds.all().map((k) => ({ ...k, todo: claims.list(k.code).counts.todo })) }));
  r.get('/claims', (req, res) => send(res, () => {
    const kind = String(req.query.kind || 'medical');
    if (!kinds.exists(kind)) throw Object.assign(new Error('Art unbekannt'), { status: 404 });
    return { ...claims.list(kind, ['todo', 'waiting', 'done', 'all'].includes(req.query.view) ? req.query.view : 'todo'), kindInfo: kinds.all().find((k) => k.code === kind) };
  }));
  r.patch('/claims/:paymentId/:target', (req, res) => send(res, () => claims.setClaim(req.params.paymentId, req.params.target, req.body || {})));
  r.get('/claim-people', (_req, res) => res.json({ people: claims.people() }));
  r.post('/claim-people', (req, res) => send(res, () => claims.savePerson({ ...req.body, id: undefined })));
  r.patch('/claim-people/:id', (req, res) => send(res, () => claims.savePerson({ ...req.body, id: req.params.id })));
  r.delete('/claim-people/:id', (req, res) => send(res, () => ({ ok: claims.removePerson(req.params.id) })));
  return r;
}

module.exports = { buildRouter };
