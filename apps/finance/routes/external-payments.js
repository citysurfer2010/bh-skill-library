'use strict';
/**
 * /api/external/payments: Zottel (MCP tool finance_payment_create) hands over invoices found in the mailbox or a
 * Drive folder. Bearer key with scope "payments", only for people with finance access. Only a reference to the mail
 * or the file travels, never the file itself; the text is read here into a draft (21.12.2026).
 */
const express = require('express');
const payments = require('../lib/payments');
const extract = require('../lib/payment-extract');
const { view } = require('./payments');
const { requireApiKey, requireScope } = require('./external');

function buildRouter() {
  const r = express.Router();
  r.use(requireApiKey, requireScope('payments'));
  r.get('/', (req, res) => res.json({ ...payments.list(req.query.status), items: payments.list(req.query.status).items.map(({ note, ...p }) => p) }));
  r.post('/', async (req, res) => {
    const b = req.body || {};
    try {
      if (!['mail', 'drive'].includes(b.source)) return res.status(400).json({ error: 'source muss mail oder drive sein' });
      if (!b.source_ref) return res.status(400).json({ error: 'source_ref fehlt (Mail- oder Datei-Id)' });
      const known = payments.duplicateOf({ source: b.source, source_ref: String(b.source_ref).slice(0, 200) });
      if (known) return res.json({ id: known, duplicate: true, payment: view(payments.get(known)) });
      let fields = {}; let note = '';
      if (typeof b.text === 'string' && b.text.trim()) {
        const read = await extract.read({ text: b.text });
        if (!read.isInvoice || read.alreadyPaid) return res.json({ skipped: read.alreadyPaid ? 'already_paid' : 'not_invoice' });
        fields = read.fields;
      } else { fields = b; note = 'Ohne Text übergeben, bitte die Felder prüfen.'; }
      const out = payments.create({ ...fields, note, source: b.source, source_ref: b.source_ref, source_title: b.source_title, source_url: b.source_url }, req.apiUserId);
      return res.status(out.duplicate ? 200 : 201).json({ ...out, payment: view(payments.get(out.id)) });
    } catch (e) { return res.status(e.status || 500).json({ error: e.status ? e.message : 'Das hat nicht geklappt' }); }
  });
  return r;
}

module.exports = { buildRouter };
