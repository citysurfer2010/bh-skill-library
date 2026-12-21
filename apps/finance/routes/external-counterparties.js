'use strict';
/**
 * /api/external/counterparties (21.12.2026): whom the family pays or gets money from, for the contacts app's suggestions.
 * Payees of payment orders (with IBAN) and counterparties of bank bookings seen at least twice. Same callers as
 * /api/external/payments: a platform app acting for a user with finance access, or a Bearer key with scope "payments".
 */
const express = require('express');
const { getDb } = require('../lib/db');
const { auth } = require('./external-payments');

function counterparties() {
  const db = getDb();
  const pay = db.prepare(`SELECT payee AS name, max(iban) AS iban, count(*) AS hits, sum(coalesce(amount_cents, 0)) AS total_cents, max(coalesce(invoice_on, substr(created_at, 1, 10))) AS last_on
    FROM payments WHERE payee != '' GROUP BY lower(payee)`).all().map((r) => ({ ...r, source: 'payments' }));
  const tx = db.prepare(`SELECT counterparty AS name, '' AS iban, count(*) AS hits, sum(abs(amount_cents)) AS total_cents, max(booked_on) AS last_on
    FROM transactions WHERE counterparty != '' GROUP BY lower(counterparty) HAVING count(*) >= 2 ORDER BY count(*) DESC LIMIT 1500`).all().map((r) => ({ ...r, source: 'bank' }));
  return [...pay, ...tx];
}

function buildRouter() {
  const r = express.Router();
  r.use(auth);
  r.get('/', (_req, res) => res.json({ items: counterparties() }));
  return r;
}

module.exports = { buildRouter, counterparties };
