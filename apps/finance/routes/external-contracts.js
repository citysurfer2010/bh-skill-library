'use strict';
/**
 * /api/external/contracts (21.12.2026) for the DMS: the list, and the contract a document names by its contract or policy
 * number (/match?no=…). Same callers as /api/external/payments (platform app for a user with finance access).
 */
const express = require('express');
const contracts = require('../lib/contracts');
const { auth } = require('./external-payments');

const plain = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function buildRouter() {
  const r = express.Router();
  r.use(auth);
  r.get('/', (_req, res) => res.json({ items: contracts.list('all').items.map(({ number, title, partner, partner_name, contract_no, status }) => ({ number, title, partner, partner_name, contract_no, status })) }));
  r.get('/match', (req, res) => {
    const no = plain(req.query.no);
    const hits = no.length >= 4 ? contracts.list('all').items.filter((c) => plain(c.contract_no) === no) : [];
    res.json({ contract: hits.length === 1 ? { number: hits[0].number, title: hits[0].title, partner: hits[0].partner } : null });
  });
  return r;
}

module.exports = { buildRouter };
