'use strict';
/**
 * Serves pdf.js for BHDocumentViewer from node_modules (dependency pdfjs-dist, fixed version), no CDN.
 *   require('./lib/bh-pdfjs-assets').mount(app)   // → /vendor/pdfjs/…
 * Source: skills/bh-ui-modules, copies are written by scripts/sync-ui-modules.sh.
 */
const path = require('path');
const express = require('express');

const DIRS = ['legacy/build', 'cmaps', 'standard_fonts', 'wasm', 'iccs'];

function mount(app, base = '/vendor/pdfjs') {
  const root = path.dirname(require.resolve('pdfjs-dist/package.json'));
  // no-cache: the browser asks each time and gets 304, so a new version never meets an old worker
  const options = { index: false, fallthrough: false, setHeaders: (res, file) => { res.set('Cache-Control', 'no-cache'); if (file.endsWith('.mjs')) res.set('Content-Type', 'text/javascript; charset=utf-8'); } };
  for (const dir of DIRS) app.use(`${base}/${dir}`, express.static(path.join(root, dir), options));
}

module.exports = { mount };
