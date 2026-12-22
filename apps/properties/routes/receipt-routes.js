'use strict';
/** The receipts beside a statement: read only and for the browser only (no tool, no route for apps). */
const receipts = require('../lib/receipts');

const guarded = (handler) => async (req, res, next) => {
  try { await handler(req, res); } catch (e) { if (!e.status) return next(e); res.status(e.status).json({ error: e.message }); }
};

function mountReceipts(router, guards) {
  const user = (req) => ({ email: req.user.email, role: 'admin', via: 'web' });
  router.get('/agreements/:ref/receipts', ...guards, guarded((req, res) => { res.json(receipts.receipts(req.params.ref, req.query)); }));
  router.get('/agreements/:ref/receipt.pdf', ...guards, guarded(async (req, res) => {
    const f = await receipts.file(req.params.ref, req.query, user(req));
    res.set({ 'Content-Type': f.type, 'Content-Disposition': `inline; filename="${f.name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(f.bytes);
  }));
  router.get('/statements/:ref/enclosures', ...guards, guarded(async (req, res) => { res.json(await receipts.enclosures(req.params.ref, req.query, user(req))); }));
  return router;
}

module.exports = { mountReceipts };
