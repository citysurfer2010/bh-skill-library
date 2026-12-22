'use strict';
/**
 * Every route once: mounted for the page under /api and for apps and tools under /api/external.
 * [method, path, tool of skills/bh-properties, handler(req, user)]
 */
const records = require('../lib/records');
const overview = require('../lib/overview');
const dossier = require('../lib/dossier');
const utility = require('../lib/utility');
const other = require('../lib/external-apps');
const { schema } = require('../lib/schema-info');

/** Tools (via api) get short lists unless they ask for more; the page gets everything. */
const short = (req, user, limit = 25) => (user.via === 'api' ? { limit, ...req.query } : req.query);
const trimmed = (out, req, user) => (user.via === 'api' ? { ...out, events: out.events.slice(0, Number(req.query.events) || 10) } : out);

const ROUTES = [
  ['get', '/schema', 'schema', (req, user) => schema(req.query.object, user.via === 'api')],
  ['get', '/overview', 'overview', (req, user) => overview.overview(short(req, user))],
  ['get', '/portfolio', 'portfolio', () => overview.portfolio()],
  ['get', '/units/:ref/dossier', 'unit', (req, user) => trimmed(dossier.unitDossier(req.params.ref), req, user)],
  ['get', '/units/:ref/related', 'related', (req, user) => other.related(req.params.ref, user)],
  ['get', '/places/:ref', 'place', (req, user) => trimmed(dossier.placeDossier(req.params.ref), req, user)],
  ['get', '/records/:object', 'list', (req) => records.list(req.params.object, req.query)],
  ['post', '/records/:object', 'create', (req, user) => records.create(req.params.object, req.body || {}, user)],
  ['get', '/records/:object/:ref', 'get', (req, user) => trimmed(records.get(req.params.object, req.params.ref), req, user)],
  ['patch', '/records/:object/:ref', 'update', (req, user) => records.update(req.params.object, req.params.ref, req.body || {}, user)],
  ['delete', '/records/:object/:ref', 'archive', (req, user) => records.archive(req.params.object, req.params.ref, req.query, user)],
  ['post', '/records/:object/:ref/restore', 'restore', (req, user) => records.restore(req.params.object, req.params.ref, req.body || {}, user)],
  ['get', '/agreements/:ref/preview', 'preview', (req) => utility.preview(req.params.ref, req.query)],
  ['post', '/agreements/:ref/statements', 'statement_save', (req, user) => utility.saveDraft(req.params.ref, req.body || {}, user)],
  ['post', '/statements/:ref/release', 'statement_release', (req, user) => utility.release(req.params.ref, req.body || {}, user)],
  ['post', '/statements/:ref/cancel', 'statement_cancel', (req, user) => utility.cancel(req.params.ref, req.body || {}, user)],
  ['get', '/link-targets', 'search_targets', (req, user) => other.targets(req.query, user)],
  ['get', '/suggestions', 'suggestions', (req, user) => other.suggestions(user, short(req, user).limit)],
  ['post', '/suggestions/take-over', 'take_over', (req, user) => other.takeOver(req.body || {}, user)],
];

module.exports = { ROUTES };
