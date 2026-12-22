'use strict';
/**
 * /api/external/payments: Zottel (MCP tool finance_payment_create) hands over invoices found in the mailbox or a
 * Drive folder. Either a Bearer key with scope "payments" or an app of the platform acting for a user (lib/app-caller.js),
 * only for people with finance access. A mail travels as reference + text; a Drive file may come along as base64
 * (file: { name, mime, base64 }) so the original can be opened here (21.12.2026).
 */
const express = require('express');
const payments = require('../lib/payments');
const extract = require('../lib/payment-extract');
const { view } = require('./payments');
const { requireApiKey, requireScope } = require('./external');
const { callerOf } = require('../lib/app-caller');

const FILE_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);
const MAX_FILE = 15 * 1024 * 1024;

function auth(req, res, next) {
  let user;
  try { user = callerOf(req); } catch (e) { return res.status(e.status).json({ error: e.message }); }
  if (!user) return requireApiKey(req, res, () => requireScope('payments')(req, res, next));
  req.apiUserId = user.email;
  return next();
}

/** The optional file of a Drive invoice → { buffer, name, mime } | null; throws 400/413/415. */
function fileOf(f) {
  if (!f) return null;
  const mime = String(f.mime || '');
  if (!FILE_TYPES.has(mime)) throw Object.assign(new Error('Nur PDF, JPG, PNG oder WebP'), { status: 415 });
  const buffer = Buffer.from(String(f.base64 || ''), 'base64');
  if (!buffer.length) throw Object.assign(new Error('Die Datei ist leer'), { status: 400 });
  if (buffer.length > MAX_FILE) throw Object.assign(new Error('Die Datei ist größer als 15 MB'), { status: 413 });
  return { buffer, mime, name: String(f.name || 'Rechnung').slice(0, 200) };
}

function buildRouter() {
  const r = express.Router();
  r.use(auth);
  r.use(require('./external-orders').buildRouter());
  r.get('/may', (req, res) => res.json({ may: true, as: req.apiUserId }));
  r.get('/', (req, res) => {
    const out = payments.list(req.query.status, req.apiUserId);
    res.json({ ...out, items: out.items.map(({ note, ...p }) => p) });
  });
  r.post('/', async (req, res) => {
    const b = req.body || {};
    try {
      if (!['mail', 'drive'].includes(b.source)) return res.status(400).json({ error: 'source muss mail oder drive sein' });
      if (!b.source_ref) return res.status(400).json({ error: 'source_ref fehlt (Mail- oder Datei-Id)' });
      const known = payments.duplicateOf({ source: b.source, source_ref: String(b.source_ref).slice(0, 200) });
      if (known) return res.json({ id: known, duplicate: true, payment: view(payments.get(known)) });
      let fields = {}; let note = '';
      const file = fileOf(b.file);
      if (file || (typeof b.text === 'string' && b.text.trim())) {
        const read = await extract.read(file ? { buffer: file.buffer, mime: file.mime } : { text: b.text });
        if (!read.isInvoice || read.alreadyPaid) return res.json({ skipped: read.alreadyPaid ? 'already_paid' : 'not_invoice' });
        fields = read.fields; note = read.note || '';
      } else { fields = b; note = 'Ohne Text übergeben, bitte die Felder prüfen.'; }
      const out = payments.create({ ...fields, note, source: b.source, source_ref: b.source_ref, source_title: b.source_title, source_url: b.source_url }, req.apiUserId, file);
      return res.status(out.duplicate ? 200 : 201).json({ ...out, payment: view(payments.get(out.id)) });
    } catch (e) { return res.status(e.status || 500).json({ error: e.status ? e.message : 'Das hat nicht geklappt' }); }
  });
  return r;
}

module.exports = { buildRouter, auth };
