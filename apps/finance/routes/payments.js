'use strict';
/**
 * Zahlungen (21.12.2026): payment orders for people with finance access. Upload a PDF or photo, check the draft,
 * pay with the QR code in the banking app, mark as paid with the day. Writes only from this page (sameOrigin).
 */
const express = require('express');
const multer = require('multer');
const payments = require('../lib/payments');
const extract = require('../lib/payment-extract');
const epc = require('../lib/epc');
const qr = require('../lib/qr-svg');

const MAX_BYTES = 15 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES, files: 1 } });
const MIME = new Set(['application/pdf', ...extract.IMAGES]);

const wrap = (fn) => async (req, res) => {
  try { return await fn(req, res); } catch (e) {
    if (!e.status) console.error('[finance] Zahlungen:', e.message);
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'Das hat nicht geklappt' });
  }
};
const found = (req, res, next) => { req.payment = payments.get(req.params.id); return req.payment && payments.visible(req.payment, req.user.email) ? next() : res.status(404).json({ error: 'Zahlung nicht gefunden' }); };
/** The order as the page shows it: with the QR text check. */
const { getDb } = require('../lib/db');
const { SCOPES } = require('../lib/accounts');
/** paid_from_scope: Privat / Immobilien / Treuhand of the account the payment left. */
const scopeOf = (name) => (name ? SCOPES[getDb().prepare('SELECT scope FROM accounts WHERE name = ?').get(name)?.scope || 'haushalt'] : null);
const view = (p) => ({ ...p, qr_missing: epc.missing(p), remittance: epc.remittance(p), paid_from_scope: scopeOf(p.paid_from), claims: p.kind ? require('../lib/claims').claimsOf(p.id) : null });

/** Mounted under /api with requireFinance and sameOrigin in front. */
function buildRouter() {
  const r = express.Router();
  r.get('/payments', (req, res) => res.json(payments.list(req.query.status, req.user.email)));
  r.get('/payments/:id', found, (req, res) => res.json(view(req.payment)));
  r.post('/payments', wrap((req, res) => {
    const out = payments.create({ ...req.body, source: 'manual' }, req.user.email);
    res.status(out.duplicate ? 200 : 201).json({ ...out, payment: view(payments.get(out.id)) });
  }));
  r.post('/payments/upload', upload.single('file'), wrap(async (req, res) => {
    const f = req.file;
    if (!f || !f.size) return res.status(400).json({ error: 'Keine Datei' });
    if (!MIME.has(f.mimetype)) return res.status(415).json({ error: 'Nur PDF, JPG, PNG oder WebP (Fotos vom iPhone vorher als JPG sichern)' });
    const read = await extract.read({ buffer: f.buffer, mime: f.mimetype });
    const note = [read.note, read.alreadyPaid ? 'Laut Rechnung schon bezahlt oder per Lastschrift.' : '', read.isInvoice ? '' : 'Sieht nicht nach einer Rechnung aus.'].filter(Boolean).join(' ');
    const name = Buffer.from(f.originalname || 'Rechnung', 'latin1').toString('utf8');
    const out = payments.create({ ...read.fields, note, source: 'upload', source_title: name }, req.user.email, { buffer: f.buffer, name, mime: f.mimetype });
    res.status(out.duplicate ? 200 : 201).json({ ...out, payment: view(payments.get(out.id)) });
  }));
  r.patch('/payments/:id', found, wrap((req, res) => { payments.update(req.payment.id, req.body || {}); res.json(view(payments.get(req.payment.id))); }));
  r.post('/payments/:id/status', found, wrap((req, res) => {
    payments.setStatus(req.payment.id, String(req.body?.status || ''), { on: req.body?.on, by: req.user.email, from: req.body?.from });
    res.json(view(payments.get(req.payment.id)));
  }));
  r.delete('/payments/:id', found, wrap((req, res) => { payments.remove(req.payment.id); res.json({ ok: true }); }));
  r.get('/payments/:id/file', found, (req, res) => {
    const f = payments.file(req.payment.id);
    if (!f) return res.status(404).json({ error: 'Keine Datei' });
    const inline = MIME.has(f.mime);
    res.set({ 'content-type': inline ? f.mime : 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store', 'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}` });
    return res.sendFile(f.path);
  });
  r.get('/payments/:id/qr.svg', found, (req, res) => {
    if (req.payment.source === 'case') return res.status(409).json({ error: 'Bitte im Vorgang prüfen und bezahlen' });
    const text = epc.payload(req.payment);
    if (!text) return res.status(409).json({ error: `Für den QR-Code fehlt: ${epc.missing(req.payment).join(', ')}` });
    res.set({ 'content-type': 'image/svg+xml', 'cache-control': 'private, no-store' });
    return res.send(qr.svg(text, `QR-Code zum Bezahlen an ${req.payment.payee}`));
  });
  return r;
}

module.exports = { buildRouter, view };
