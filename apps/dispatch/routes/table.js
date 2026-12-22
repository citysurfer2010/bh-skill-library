'use strict';
/**
 * The routes that apps and tools may use too, once: mounted for the page under /api and for tools under /api/external.
 * [method, path, tool of skills/bh-dispatch (null: apps only), handler(req, user)]. There is no route here that sends, checks "Geprüft",
 * resolves or cancels a delivery: those exist only for the browser (routes/shipments.js).
 */
const shipments = require('../lib/shipments');
const views = require('../lib/views');
const letters = require('../lib/letters');
const postage = require('../lib/postage');
const { fail } = require('../lib/errors');

const balance = async (_req, user) => {
  try { return { balance_cents: await postage.balance(user.email) }; } catch (e) { throw fail(`Guthaben nicht abrufbar: ${e.message}`.slice(0, 300), 502); }
};

const ROUTES = [
  ['get', '/shipments', 'list', (req) => views.list(req.query)],
  ['post', '/shipments', 'create', (req, user) => shipments.create(req.body || {}, user)],
  ['get', '/shipments/:ref', 'get', (req) => views.detail(req.params.ref)],
  ['patch', '/shipments/:ref', 'update', (req, user) => shipments.change(req.params.ref, req.body || {}, user)],
  ['post', '/shipments/:ref/discard', 'discard', (req, user) => shipments.discard(req.params.ref, user)],
  ['post', '/letters', 'letter', (req, user) => letters.create(req.body || {}, user)],
  ['patch', '/letters/:ref', 'letterUpdate', (req, user) => letters.change(req.params.ref, req.body || {}, user)],
  // for BH Immobilien: a letter from one of its templates
  ['post', '/letters/document', null, (req, user) => letters.fromDocument(req.body || {}, user)],
  ['get', '/balance', 'balance', balance],
];

module.exports = { ROUTES };
