'use strict';
/**
 * Only the web entry point may speak for a signed-in person: other containers reach this app on the shared network and
 * could set the X-User headers themselves. The entry adds X-Edge-Secret (platform/keys/setup-keys.sh). /health and
 * /api/external (own check) work without it. Also the security headers of every answer.
 */
const crypto = require('crypto');
const fs = require('fs');
const { sendError } = require('./error-page');

const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
const OPEN = /^\/(health$|api\/external(\/|$))/;

function fromEdge(headers) {
  const secret = process.env.BH_KEYS_EDGE_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  return !!headers['x-edge-secret'] && crypto.timingSafeEqual(hash(secret), hash(headers['x-edge-secret']));
}

function edgeGuard(req, res, next) {
  if (OPEN.test(req.path) || fromEdge(req.headers)) return next();
  return sendError(req, res, { status: 401, message: 'Kein Zugriff' });
}

/** Inline scripts of the pages by hash, and the one of the error page. */
function scriptHashes(htmlFile) {
  const sources = [fs.readFileSync(htmlFile, 'utf8'), require('./error-page').page({ status: 404, message: '' })];
  const found = sources.flatMap((html) => [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${crypto.createHash('sha256').update(m[1]).digest('base64')}'`));
  return [...new Set(found)];
}

function securityHeaders(htmlFile) {
  // Styles stay 'unsafe-inline': the error page and the side panel bring their own <style>.
  const csp = ["default-src 'self'", `script-src 'self' ${scriptHashes(htmlFile).join(' ')}`, "style-src 'self' 'unsafe-inline'", "img-src 'self' data:",
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join('; ');
  return (_req, res, next) => {
    res.set({ 'Content-Security-Policy': csp, 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
    next();
  };
}

module.exports = { fromEdge, edgeGuard, securityHeaders };
