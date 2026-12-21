'use strict';
/**
 * POST /api/documents/upload (22.12.2026): ONE file per request as raw body, header x-file-name = URL-encoded name. Admins from the own origin (server.js puts the same
 * guard in front as for all /api/documents routes). The work is in lib/upload-intake.js: 201 = new file in Drive and being processed, 200 = the document exists already.
 */
const express = require('express');
const uploadIntake = require('../lib/upload-intake');

const nameOf = (req) => { const raw = String(req.get('x-file-name') || ''); try { return decodeURIComponent(raw); } catch { return raw; } };

function buildRouter() {
  const r = express.Router();
  r.post('/', express.raw({ type: () => true, limit: uploadIntake.MAX_BYTES }), async (req, res) => {
    try {
      const out = await uploadIntake.ingest({ email: req.user.email, role: req.user.role }, { name: nameOf(req), bytes: req.body });
      res.status(out.duplicate ? 200 : 201).json(out);
    } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Das hat nicht geklappt' }); }
  });
  r.use((err, _req, res, _next) => res.status(err.status || 400).json({ error: err.type === 'entity.too.large' ? 'Die Datei ist größer als 30 MB' : 'Ungültige Anfrage' }));
  return r;
}

module.exports = { buildRouter };
