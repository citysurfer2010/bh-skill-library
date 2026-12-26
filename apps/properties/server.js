#!/usr/bin/env node
'use strict';
/**
 * BH Immobilien — web app. Port 3500, path "/properties".
 * Login: lib/auth.js (headers from the BH auth proxy, locally DEV_USER_EMAIL). Locally the app listens only on 127.0.0.1.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');

const { getDb, closeDb } = require('./lib/db');
const { currentUser, requireUser, requireRole } = require('./lib/auth');
const assets = require('./lib/assets');
const errorPage = require('./lib/error-page');
const people = require('./lib/people');
const recordRoutes = require('./routes/records');
const paths = require('./public/components/prop-paths');
const modules = require('./public/components/modules');

const APP_BASE = '/properties';
const APP_ID = 'properties';
const PORT = parseInt(process.env.PORT || '3500', 10);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const INDEX_HTML = path.join(PUBLIC_DIR, 'index.html');

// New on every process start: the cache buster invalidates old assets after a deploy.
const BUILD_ID = Date.now().toString(36);
const LOCAL_ASSET_RE = new RegExp(`(\\s(?:src|href))="(${APP_BASE}/[^"?]+\\.(?:js|css))"`, 'g');

function sendPage(res, htmlPath) {
  const rendered = fs.readFileSync(htmlPath, 'utf8').replace(LOCAL_ASSET_RE, (_m, attr, url) => `${attr}="${url}?v=${BUILD_ID}"`);
  res.set('Cache-Control', 'no-store, must-revalidate');
  res.type('html').send(rendered);
}

function sendBundle(type, body) {
  return (_req, res) => {
    res.set('Content-Type', `${type}; charset=utf-8`);
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(body);
  };
}

const worksWithoutUser = (p) => p === '/favicon.svg' || p === '/manifest.webmanifest' || p.startsWith('/branding/');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '2mb' }));

app.get('/health', (_req, res) => res.json({ status: 'ok', skill: APP_ID, version: require('./package.json').version }));
app.get('/api/build-id', (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ buildId: BUILD_ID });
});
app.get('/bh-styles.css', sendBundle('text/css', assets.DESIGN_CSS));
app.get('/app.css', sendBundle('text/css', assets.APP_CSS));
app.get('/app.js', sendBundle('application/javascript', assets.APP_JS));
app.get('/build-version-check.js', (_req, res) => {
  res.set('Content-Type', 'application/javascript; charset=utf-8');
  res.set('Cache-Control', 'no-cache');
  res.send(fs.readFileSync(path.join(PUBLIC_DIR, 'build-version-check.js'), 'utf8'));
});

// Apps and tools of the platform, own check via the act-as secret, hence before the user check.
app.use('/api/external', recordRoutes.buildExternalRouter(), errorPage.notFound);

app.use(currentUser);
app.use((req, res, next) => (worksWithoutUser(req.path) ? next() : requireUser(req, res, next)));

// For admins only: pages and data. Who signs in is remembered first (lib/people.js).
app.use((req, res, next) => {
  if (worksWithoutUser(req.path)) return next();
  people.remember(req.user);
  return requireRole('admin')(req, res, next);
});

// index:false so that GET / goes through sendPage with cache busters.
require('./lib/bh-pdfjs-assets').mount(app); // pdf.js for the document viewer, from node_modules
app.use(express.static(PUBLIC_DIR, { index: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

// Every view is a real path.
const LISTS = ['/', ...modules.PAGES.map((p) => p.path)];
const RECORDS = [...Object.keys(paths.PANELS).map((segment) => `/${segment}/:number`), '/statements/:number', '/statements/:number/:year', '/ledger/:number',
  '/rent-adjustments/:number', '/rent-adjustments/:number/:type'];
app.get([...LISTS, ...RECORDS], (_req, res) => sendPage(res, INDEX_HTML));

// The short addresses of earlier versions (shared links) lead on for good; what stands behind the "?" stays.
app.get(Object.keys(paths.EARLIER).flatMap((short) => [`/${short}/:number`, ...(short === 'nk' ? [`/${short}/:number/:year`] : [])]), (req, res) => {
  const [, short] = req.path.split('/');
  const { number, year } = req.params;
  const target = paths.href(paths.EARLIER[short.toLowerCase()](number), [number, year].filter(Boolean).map(encodeURIComponent).join('/'));
  const at = req.originalUrl.indexOf('?');
  res.redirect(301, `${target}${at < 0 ? '' : req.originalUrl.slice(at)}`);
});

app.get('/api/me', (req, res) => {
  const { email, name, role } = req.user;
  res.json({ id: email, email, name, role });
});
app.use('/api', recordRoutes.buildRouter());

app.use(errorPage.notFound);
app.use(errorPage.errorHandler);

if (require.main === module) {
  getDb();
  require('./lib/ledger-run').start(); // Sollstellung and bank bookings of the tenant accounts
  require('./lib/rent-run').start(); // reminders before a rent step, only while switched on
  require('./lib/adjust-run').start(); // proposals and deadlines of rent adjustments, sends nothing
  const server = app.listen(PORT, HOST, () => console.log(`[${APP_ID}] läuft auf http://${HOST}:${PORT} (Pfad: "${APP_BASE}")`));
  const stop = () => server.close(() => { closeDb(); process.exit(0); });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

module.exports = app;
