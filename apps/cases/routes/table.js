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
const followups = require('../lib/followups');
const costs = require('../lib/costs');
const payment = require('../lib/payment');
const { fail } = require('../lib/errors');
const { prepare } = require('../lib/payment-prepare');
const core = require('../lib/payment-core');
const paymentSuggest = require('../lib/payment-suggest');
const letters = require('../lib/letters');
const mail = require('../lib/mail');
const mailIntake = require('../lib/mail-intake');
const contacts = require('../lib/contacts');
const tasks = require('../lib/tasks');
const proposals = require('../lib/proposals');
const { GUIDE } = require('../lib/case-rule');
const taskMail = require('../lib/task-mail');
const { load } = require('../lib/access');
const { tx } = require('../lib/db');
const { PRIORITIES, ASSIGNEES } = require('../lib/case-fields');

const meta = (user) => ({
  groups: types.GROUPS,
  types: types.list(), phases: types.PHASE_LABELS, priorities: PRIORITIES, assignees: ASSIGNEES, link_kinds: links.KINDS,
  icons: types.ICONS, people: people.admins(), units: query.units(user), guide: GUIDE,
});
const linking = (fn) => (req, user) => tx(() => { const c = load(req.params.ref, user); fn(c, req, user); return view.detail(c, user); });

/** That money was paid says a person in the browser (or the booking), never a tool. */
function personPaid(req, user) {
  const body = req.body || {};
  if (user.via !== 'web' && body.paid_on !== undefined) throw fail('„Bezahlt am“ kann nur ein Mensch im Browser angeben');
  return body;
}

async function update(req, user) {
  // closing asks about open money: know first what is really open
  if (req.body?.status !== undefined) await paymentSuggest.syncPrivacy(req.params.ref, user);
  const out = caseUpdate.update(req.params.ref, req.body || {}, user);
  // a case that turned private: BH Finanzen hides its payments from others
  if (req.body?.private !== undefined || req.body?.parent !== undefined) await paymentSuggest.syncPrivacy(out.number, user);
  return out;
}

const ROUTES = [
  ['get', '/case-types', 'types', (_req, user) => meta(user)],
  ['post', '/case-types/:key/subtypes', 'addSubtype', (req) => types.addSubtype(req.params.key, req.body?.label)],
  ['patch', '/case-types/:key/subtypes/:sub', 'changeSubtype', (req) => types.changeSubtype(req.params.key, req.params.sub, req.body || {})],
  ['post', '/contacts', 'createContact', (req, user) => contacts.create(req.body || {}, user)],
  ['get', '/contacts/:contact', 'contactInfo', (req, user) => contacts.info(req.params.contact, user)],
  ['get', '/link-targets', 'search_targets', (req, user) => targets.search(req.query, user)],
  ['get', '/cases', 'list', (req, user) => paymentSuggest.withAccounts(query.list(req.query, user), user)],
  ['post', '/cases', 'create', (req, user) => cases.create({ ...req.body, parent: undefined }, user)],
  ['get', '/cases/:ref', 'get', (req, user) => view.detail(load(req.params.ref, user), user)],
  ['patch', '/cases/:ref', 'update', (req, user) => update(req, user)],
  ['delete', '/cases/:ref', 'delete', (req, user) => cases.remove(req.params.ref, user)],
  ['post', '/cases/:ref/subcases', 'createSub', (req, user) => cases.create({ ...req.body, parent: load(req.params.ref, user).number }, user)],
  ['get', '/costs', 'costs', (req, user) => costs.report(req.query, user)],
  ['get', '/finance-accounts', 'accounts', (_req, user) => costs.accounts(user)],
  ['get', '/cases/:ref/costs', 'listCosts', (req, user) => costs.list(load(req.params.ref, user), user)],
  ['post', '/cases/:ref/costs', 'addCost', (req, user) => costs.add(req.params.ref, personPaid(req, user), user)],
  ['patch', '/cases/:ref/costs/:id', 'changeCost', (req, user) => costs.change(req.params.ref, req.params.id, personPaid(req, user), user)],
  ['delete', '/cases/:ref/costs/:id', 'removeCost', (req, user) => costs.remove(req.params.ref, req.params.id, user)],
  ['get', '/cases/:ref/costs/:id/bookings', 'suggestBooking', (req, user) => costs.suggest(req.params.ref, req.params.id, user)],
  ['get', '/cases/:ref/payment', 'getPayment', (req, user) => payment.state(req.params.ref, user)],
  ['put', '/cases/:ref/payment', 'preparePayment', (req, user) => prepare(req.params.ref, req.body || {}, user)],
  ['put', '/cases/:ref/payment/account', 'paymentAccount', (req, user) => paymentSuggest.account(req.params.ref, req.body || {}, user)],
  ['get', '/cases/:ref/payment/suggestions', 'paymentSuggestions', (req, user) => paymentSuggest.suggestions(req.params.ref, req.query, user)],
  ['post', '/cases/:ref/payment/link', 'linkPayment', (req, user) => paymentSuggest.link(req.params.ref, req.body || {}, user)],
  ['get', '/cases/:ref/subject', 'subject', (req, user) => letters.subject(req.params.ref, req.query, user)],
  ['post', '/cases/:ref/letters', 'letter', (req, user) => letters.create(req.params.ref, req.body || {}, user)],
  ['get', '/cases/:ref/mails', 'mails', (req, user) => mail.list(req.params.ref, user)],
  ['post', '/cases/:ref/mails/:message', 'decideMail', (req, user) => mailIntake.decide(req.params.ref, req.params.message, req.body || {}, user)],
  ['get', '/actions', 'actions', (req, user) => tasks.mine(req.query, user)],
  ['get', '/proposals', 'proposals', (_req, user) => ({ items: proposals.list(user.email) })],
  ['post', '/proposals/:id', 'decideProposal', (req, user) => proposals.decide(req.params.id, req.body || {}, user)],
  ['post', '/cases/:ref/tasks', 'addAction', (req, user) => tasks.add(req.params.ref, req.body || {}, user)],
  ['post', '/cases/:ref/tasks/skip', 'skipAction', (req, user) => tasks.skip(req.params.ref, req.body || {}, user)],
  ['patch', '/cases/:ref/tasks/:task', 'changeAction', (req, user) => tasks.change(req.params.ref, req.params.task, req.body || {}, user)],
  ['post', '/cases/:ref/followups', 'followup', (req, user) => followups.create(req.params.ref, req.body || {}, user)],
  ['post', '/cases/:ref/comments', 'comment', (req, user) => cases.comment(req.params.ref, req.body || {}, user)],
  ['put', '/cases/:ref/documents', 'document', (req, user) => checks.set(req.params.ref, req.body || {}, user)],
  ['post', '/cases/:ref/links', 'link', linking((c, req, user) => links.add(c, req.body || {}, user))],
  ['delete', '/cases/:ref/links', 'unlink', linking((c, req, user) => links.remove(c, req.query, user))],
];

/** Human confirmations: only a signed-in admin in the browser, never an app key or a tool. [method, path, handler] */
const PERSON = [
  ['put', '/cases/:ref/costs/:id/booking', (req, user) => costs.assign(req.params.ref, req.params.id, req.body || {}, user)],
  ['get', '/cases/:ref/tasks/:task/mail', (req, user) => taskMail.read(req.params.ref, req.params.task, user)],
  ['post', '/cases/:ref/tasks/:task/send', (req, user) => taskMail.send(req.params.ref, req.params.task, req.body || {}, user)],
  ['post', '/cases/:ref/payment/confirm', (req, user) => payment.confirm(req.params.ref, req.body || {}, user)],
  ['get', '/cases/:ref/payment/qr', (req, user) => payment.qr(req.params.ref, user, req.query.finance_id)],
  ['post', '/cases/:ref/payment/paid', (req, user) => payment.paid(req.params.ref, req.body || {}, user)],
  ['post', '/cases/:ref/payment/cancel', (req, user) => payment.cancel(req.params.ref, req.body || {}, user)],
];

module.exports = { ROUTES, PERSON };
