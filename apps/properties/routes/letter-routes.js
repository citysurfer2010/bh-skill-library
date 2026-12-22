'use strict';
/** The PDF answers of the statement letter: for the browser only. The JSON routes are in routes/table.js. */
const letter = require('../lib/letter');

function sendPdf(res, bytes, name) {
  res.set('Content-Type', 'application/pdf');
  res.set('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.set('Cache-Control', 'no-store');
  res.send(bytes);
}
const pdf = (handler) => async (req, res, next) => {
  try { await handler(req, res); } catch (e) { if (!e.status) return next(e); res.status(e.status).json({ error: e.message }); }
};

function mountFiles(router, guards) {
  const user = (req) => ({ email: req.user.email, role: 'admin', via: 'web' });
  router.get('/statements/:ref/letter.pdf', ...guards, pdf((req, res) => { const f = letter.file(req.params.ref, req.query.letter); sendPdf(res, f.bytes, f.name); }));
  router.get('/statements/:ref/letter-preview.pdf', ...guards, pdf(async (req, res) => {
    const out = await letter.preview(req.params.ref, req.query, user(req));
    res.set('X-Letter-Check', out.check); // the hash of exactly this file: a release refers to what was shown
    sendPdf(res, out.bytes, 'Entwurf.pdf');
  }));
  // the preview answers with what still blocks a release, without the file
  router.get('/statements/:ref/letter-check', ...guards, pdf(async (req, res) => { const out = await letter.preview(req.params.ref, req.query, user(req)); const { bytes, ...seen } = out; res.json({ ...seen, size: bytes.length }); }));
  router.post('/letter-template/preview.pdf', ...guards, pdf(async (req, res) => sendPdf(res, await letter.templatePreview(req.body || {}), 'Vorlage.pdf')));
  return router;
}

module.exports = { mountFiles };
