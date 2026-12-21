'use strict';
/** One way to answer errors in the routes: known errors with their message and code, everything else goes to the error page. */
const wrap = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (!res.headersSent) res.json(out);
  } catch (e) {
    if (e.known) res.status(e.status).json({ error: e.message, code: e.code });
    else next(e);
  }
};

module.exports = { wrap };
