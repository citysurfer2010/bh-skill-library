'use strict';
/**
 * /api/external/units (21.12.2026) for the DMS: the flats of the estate module, and the flat a written place names
 * (/match?place=…, only when exactly one flat fits). Same callers as /api/external/payments.
 */
const express = require('express');
const { getDb } = require('../lib/db');
const { unitsFor } = require('../lib/estate-links');
const { auth } = require('./external-payments');

/** "10115, Berlin, Musterstraße 3a" + "WE 27" → "Musterstraße 3a, WE 27" */
const label = (u) => [String(u.address).split(',').slice(2).join(',').trim() || u.address, u.unit].filter(Boolean).join(', ');
/** Documents name a flat as "Wohnung 27", "Whg. 27", "Einheit 27" or "WE-Nr. 27"; the estate matcher knows "WE 27". */
const asWe = (place) => String(place || '').slice(0, 300).replace(/\b(?:wohnung(?:s-?nr\.?)?|whg\.?|einheit|we-?nr\.?)\s*(\d+)/gi, 'WE $1');
const all = () => getDb().prepare('SELECT unit_key, address, unit FROM estate_units ORDER BY address, unit').all();

function buildRouter() {
  const r = express.Router();
  r.use(auth);
  r.get('/', (_req, res) => res.json({ items: all().map((u) => ({ unit_key: u.unit_key, label: label(u) })) }));
  r.get('/match', (req, res) => {
    const hits = unitsFor(asWe(req.query.place));
    const u = hits.length === 1 ? all().find((x) => x.unit_key === hits[0]) : null;
    res.json({ unit: u ? { unit_key: u.unit_key, label: label(u) } : null });
  });
  return r;
}

module.exports = { buildRouter };
