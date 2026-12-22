'use strict';
/** The few settings, with their defaults. */
const { getDb } = require('./db');
const { fail } = require('./errors');

const DEFAULTS = { threshold_cents: 25000, registered: 'einwurf', sender: '' };

function get() {
  const stored = Object.fromEntries(getDb().prepare('SELECT key, value FROM settings').all().map((r) => [r.key, JSON.parse(r.value)]));
  return { ...DEFAULTS, ...stored };
}

function save(input) {
  const out = {};
  if (input.threshold_cents !== undefined) {
    const n = input.threshold_cents;
    if (!Number.isInteger(n) || n < 0 || n > 1e9) throw fail('Grenze: Betrag in ganzen Cent');
    out.threshold_cents = n;
  }
  if (input.registered !== undefined) {
    if (!['none', 'einwurf', 'einschreiben'].includes(input.registered)) throw fail('Einschreiben: none, einwurf oder einschreiben');
    out.registered = input.registered;
  }
  if (input.sender !== undefined) out.sender = String(input.sender).trim().slice(0, 200);
  const put = getDb().prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  for (const [k, v] of Object.entries(out)) put.run(k, JSON.stringify(v));
  return get();
}

module.exports = { get, save, DEFAULTS };
