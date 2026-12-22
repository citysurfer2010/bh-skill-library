#!/usr/bin/env node
'use strict';
/**
 * Finanzen — web app. Port 3070, path "/finance".
 * Login: lib/auth.js (headers from the BH auth proxy, locally DEV_USER_EMAIL). Locally the app listens only on 127.0.0.1.
 */
const express = require('express');
const path = require('path');
const fs = require('fs');

const { getDb, closeDb } = require('./lib/db');
const { currentUser, requireUser, requireRole } = require('./lib/auth');
const assets = require('./lib/assets');
const errorPage = require('./lib/error-page');
const externalRoutes = require('./routes/external');
const apiKeyRoutes = require('./routes/api-keys');
const financeRoutes = require('./routes/finance');
const bankRoutes = require('./routes/bank');
const amazonRoutes = require('./routes/amazon');

const APP_BASE = '/finance';
const APP_ID = 'finance';
const PORT = parseInt(process.env.PORT || '3070', 10);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, 'public');
const INDEX_HTML = path.join(PUBLIC_DIR, 'index.html');
const ADMIN_HTML = path.join(PUBLIC_DIR, 'admin.html');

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
// Invoices from Drive come with their file (up to 15 MB, base64); everything else stays at 2 MB.
app.use('/api/external/payments', express.json({ limit: '22mb' }));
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

// Bearer API for external clients, own check via API key, hence before the user check.
app.use('/api/external/finance', require('./routes/external-finance').buildRouter());
app.use('/api/external/payments', require('./routes/external-payments').buildRouter());
app.use('/api/external/counterparties', require('./routes/external-counterparties').buildRouter());
app.use('/api/external/contracts', require('./routes/external-contracts').buildRouter());
app.use('/api/external/units', require('./routes/external-units').buildRouter());
app.use('/api/external/bookings', require('./routes/external-bookings').buildRouter());
app.use('/api/external', externalRoutes.buildRouter());

app.use(currentUser);
app.use((req, res, next) => (worksWithoutUser(req.path) ? next() : requireUser(req, res, next)));

// Before express.static, otherwise admin.html would be reachable without a role check.
app.get(['/admin', '/admin/', '/admin.html'], requireRole('admin'), (_req, res) => sendPage(res, ADMIN_HTML));

// index:false so that GET / goes through sendPage with cache busters.
app.use(express.static(PUBLIC_DIR, { index: false, setHeaders: (res) => res.set('Cache-Control', 'no-cache') }));

// Every view is a real path.
app.get(['/', '/transactions', '/transactions/:id', '/investments', '/accounts', '/import', '/categories', '/loans', '/estate', '/amazon', '/housing', '/wealth', '/tax', '/tax/:year', '/payments', '/payments/:id', '/contracts', '/contracts/:number', '/payments/kind/:kind', '/payments/kind/:kind/:id', /^\/(\d{4}|all)\/?$/, /^\/(\d{4}|all)\/(transactions|investments)\/?$/], (_req, res) => sendPage(res, INDEX_HTML));

app.get('/api/me', (req, res) => {
  const { email, name, role } = req.user;
  res.json({ id: email, email, name, role, finance: financeRoutes.mayUse(req.user) });
});
app.use('/api/me/api-keys', apiKeyRoutes.buildRouter());
app.use('/api/bank', bankRoutes.buildRouter(financeRoutes));
app.use('/api/amazon', amazonRoutes.buildRouter(financeRoutes));
app.use('/api/payments', financeRoutes.sameOrigin, financeRoutes.requireFinance);
app.use(['/api/invoice-kinds', '/api/claims', '/api/claim-people'], financeRoutes.sameOrigin, financeRoutes.requireFinance);
app.use(['/api/contracts', '/api/contract-partners', '/api/contract-transactions'], financeRoutes.sameOrigin, financeRoutes.requireFinance);
app.use('/api', require('./routes/contract-suggestions').buildRouter());
app.use('/api', require('./routes/contracts').buildRouter());
app.use('/api', require('./routes/payments').buildRouter());
app.use('/api', require('./routes/claims').buildRouter());
app.use('/api', financeRoutes.buildRouter());

app.use(errorPage.notFound);
app.use(errorPage.errorHandler);

if (require.main === module) {
  getDb();
  const server = app.listen(PORT, HOST, () => console.log(`[${APP_ID}] läuft auf http://${HOST}:${PORT} (Pfad: "${APP_BASE}")`));
  bankRoutes.startSchedule();
  amazonRoutes.startSchedule();
  try { require('./lib/amazon').link(); } catch (e) { console.error(`[${APP_ID}] Amazon-Zuordnung:`, e.message); }
  try { const r = require('./lib/text-rules').detect(); if (r.changed) console.log(`[${APP_ID}] Textregeln: ${r.changed} Buchungen zugeordnet`); } catch (e) { console.error(`[${APP_ID}] Textregeln:`, e.message); }
  try { const w = require('./lib/wallets').detect(); if (w.transfers + w.booked + w.open) console.log(`[${APP_ID}] PayPal/Kreditkarte: ${w.transfers} Transfers, ${w.booked} Einkäufe zugeordnet, ${w.open} offen`); } catch (e) { console.error(`[${APP_ID}] PayPal/Kreditkarte:`, e.message); }
  try { const s = require('./lib/loan-split').detect(); if (s.split) console.log(`[${APP_ID}] Darlehensraten in Zins und Tilgung geteilt: ${s.split}`); } catch (e) { console.error(`[${APP_ID}] Zins/Tilgung:`, e.message); }
  try { const t = require('./lib/transfers').detect(); if (t.byIban + t.byPair) console.log(`[${APP_ID}] Geldtransfers erkannt: ${t.byIban} über IBAN, ${t.byPair} als Paar`); } catch (e) { console.error(`[${APP_ID}] Transfer-Erkennung:`, e.message); }
  const stop = () => server.close(() => { closeDb(); process.exit(0); });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

module.exports = app;
