'use strict';
/** The letter of a rent adjustment as PDF: the released file, else a preview marked as draft. For the page only. */
const { pdf } = require('../lib/adjust-send');

function mountAdjustFiles(router, guards) {
  router.get('/rent-adjustments/:ref/letter.pdf', ...guards, async (req, res, next) => {
    try {
      const bytes = await pdf(req.params.ref, { email: req.user.email });
      res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline', 'Cache-Control': 'no-store' }).send(bytes);
    } catch (e) { if (!e.status) next(e); else res.status(e.status).json({ error: e.message }); }
  });
  return router;
}

module.exports = { mountAdjustFiles };
