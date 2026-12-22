'use strict';
/**
 * Every route of the board, once: mounted for the page under /api and for apps and tools under /api/external.
 * [method, path, tool of skills/bh-cases, handler(req, user)]
 */
const cases = require('../lib/cases');
const caseUpdate = require('../lib/case-update');
const query = require('../lib/query');
const targets = require('../lib/targets');
const links = require('../lib/links');
const checks = require('../lib/checks');
const view = require('../lib/view');
const types = require('../lib/types');
const people = require('../lib/people');
const { load } = require('../lib/access');
const { tx } = require('../lib/db');
const { PRIORITIES, ASSIGNEES } = require('../lib/case-fields');

const meta = (user) => ({
  types: types.list(), phases: types.PHASE_LABELS, priorities: PRIORITIES, assignees: ASSIGNEES, link_kinds: links.KINDS,
  icons: types.ICONS, people: people.admins(), units: query.units(user),
});
const linking = (fn) => (req, user) => tx(() => { const c = load(req.params.ref, user); fn(c, req, user); return view.detail(c, user); });

const ROUTES = [
  ['get', '/case-types', 'types', (_req, user) => meta(user)],
  ['get', '/link-targets', 'search_targets', (req, user) => targets.search(req.query, user)],
  ['get', '/cases', 'list', (req, user) => query.list(req.query, user)],
  ['post', '/cases', 'create', (req, user) => cases.create({ ...req.body, parent: undefined }, user)],
  ['get', '/cases/:ref', 'get', (req, user) => view.detail(load(req.params.ref, user), user)],
  ['patch', '/cases/:ref', 'update', (req, user) => caseUpdate.update(req.params.ref, req.body || {}, user)],
  ['delete', '/cases/:ref', 'delete', (req, user) => cases.remove(req.params.ref, user)],
  ['post', '/cases/:ref/subcases', 'createSub', (req, user) => cases.create({ ...req.body, parent: load(req.params.ref, user).number }, user)],
  ['post', '/cases/:ref/comments', 'comment', (req, user) => cases.comment(req.params.ref, req.body || {}, user)],
  ['put', '/cases/:ref/documents', 'document', (req, user) => checks.set(req.params.ref, req.body || {}, user)],
  ['post', '/cases/:ref/links', 'link', linking((c, req, user) => links.add(c, req.body || {}, user))],
  ['delete', '/cases/:ref/links', 'unlink', linking((c, req, user) => links.remove(c, req.query, user))],
];

module.exports = { ROUTES };
