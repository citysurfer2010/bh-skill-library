'use strict';
/**
 * /api/external/bookings?iban=&from=&to= (26.12.2) for BH Immobilien: the bookings of one own bank account in a period, read only.
 * Same callers as /api/external/payments (platform app for a user with finance access). iban is the own account; each item names
 * the IBAN of the other side. An account that is not read from the bank is an error, never an empty list.
 */
const express = require('express');
const { getDb } = require('../lib/db');
const { auth } = require('./external-payments');

const DAY = /^\d{4}-\d{2}-\d{2}$/;

function buildRouter() {
  const r = express.Router();
  r.use(auth);
  r.get('/', (req, res) => {
    const iban = String(req.query.iban || '').replace(/\s/g, '').toUpperCase();
    const { from, to } = req.query;
    if (!iban || !DAY.test(String(from || '')) || !DAY.test(String(to || ''))) return res.status(400).json({ error: 'iban, from und to (JJJJ-MM-TT) angeben' });
    const accounts = getDb().prepare('SELECT label FROM bank_accounts WHERE iban = ?').all(iban).map((a) => a.label);
    if (!accounts.length) return res.status(404).json({ error: 'Für dieses Konto liegen in BH Finanzen keine Buchungen vor' });
    const items = getDb().prepare(`SELECT id, booked_on, amount_cents, counterparty, coalesce(counterparty_iban, '') AS iban, text FROM transactions
      WHERE account IN (${accounts.map(() => '?').join(', ')}) AND booked_on >= ? AND booked_on <= ? ORDER BY booked_on, id`).all(...accounts, String(from), String(to));
    return res.json({ items });
  });
  return r;
}

module.exports = { buildRouter };
