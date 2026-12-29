'use strict';
/**
 * Every route once: mounted for the page under /api and for apps and tools under /api/external.
 * [method, path, tool of skills/bh-properties, handler(req, user)]
 */
const records = require('../lib/records');
const overview = require('../lib/overview');
const dossier = require('../lib/dossier');
const { list } = require('../lib/lists');
const deposits = require('../lib/deposits');
const utility = require('../lib/utility');
const other = require('../lib/external-apps');
const repairs = require('../lib/repairs');
const { delivery } = require('../lib/delivery');
const letter = require('../lib/letter');
const items = require('../lib/statement-items');
const template = require('../lib/letter-template');
const letterDiscard = require('../lib/letter-discard');
const weg = require('../lib/weg');
const documents = require('../lib/documents');
const houseMoney = require('../lib/house-money-import');
const ledger = require('../lib/ledger-view');
const ledgerRun = require('../lib/ledger-run');
const ledgerAssign = require('../lib/ledger-assign');
const ledgerPayments = require('../lib/ledger-payments');
const ledgerBookings = require('../lib/ledger-bookings');
const ledgerSettings = require('../lib/ledger-account-settings');
const payments = require('../lib/payments');
const rentOverview = require('../lib/rent-overview');
const rentSettings = require('../lib/rent-settings');
const { resolve } = require('../lib/values');
const adjust = require('../lib/adjust-store');
const adjustView = require('../lib/adjust-view');
const adjustProgress = require('../lib/adjust-progress');
const adjustSend = require('../lib/adjust-send');
const adjustAnswer = require('../lib/adjust-answer');
const adjustRun = require('../lib/adjust-run');
const adjustValues = require('../lib/adjust-values');
const adjustCorrect = require('../lib/adjust-correct');
const notice = require('../lib/notice');
const { periodOf } = utility;
const { schema } = require('../lib/schema-info');

/** Tools (via api) get short lists unless they ask for more; the page gets everything. */
const short = (req, user, limit = 25) => (user.via === 'api' ? { limit, ...req.query } : req.query);
const trimmed = (out, req, user) => (user.via === 'api' ? { ...out, events: out.events.slice(0, Number(req.query.events) || 10) } : out);

/** What BH Vorgänge says about the repair costs of the period; an old released version by its number needs none. */
async function costs(agreement, query, user) {
  if (query.statement) return null;
  return repairs.fetchCosts(resolve('agreement', agreement), periodOf(query), user);
}
const statementCosts = (ref, user) => {
  const s = resolve('utility_statement', ref);
  return costs(resolve('agreement', s.agreement).number, { period_from: s.period_from, period_to: s.period_to }, user);
};
async function decideRepairs(req, user) {
  const body = req.body || {};
  const period = periodOf(body);
  return repairs.decide(req.params.ref, body, user, period, await costs(req.params.ref, body, user));
}

const ROUTES = [
  ['get', '/schema', 'schema', (req, user) => schema(req.query.object, user.via === 'api')],
  ['get', '/overview', 'overview', (req, user) => overview.overview(short(req, user))],
  ['get', '/portfolio', 'portfolio', () => overview.portfolio()],
  ['get', '/lists/:list', 'list_view', (req, user) => list(req.params.list, short(req, user), user)],
  ['get', '/dossiers/:object/:ref', 'get_dossier', (req, user) => trimmed(dossier.dossier(req.params.object, req.params.ref), req, user)],
  ['get', '/units/:ref/dossier', 'unit', (req, user) => trimmed(dossier.unitDossier(req.params.ref), req, user)],
  ['get', '/units/:ref/related', 'related', (req, user) => other.related(req.params.ref, user)],
  ['get', '/places/:ref', 'place', (req, user) => trimmed(dossier.placeDossier(req.params.ref), req, user)],
  ['get', '/records/:object', 'list', (req) => records.list(req.params.object, req.query)],
  ['post', '/records/:object', 'create', (req, user) => records.create(req.params.object, req.body || {}, user)],
  ['get', '/records/:object/:ref', 'get', (req, user) => trimmed(records.get(req.params.object, req.params.ref), req, user)],
  ['patch', '/records/:object/:ref', 'update', (req, user) => records.update(req.params.object, req.params.ref, req.body || {}, user)],
  ['delete', '/records/:object/:ref', 'archive', (req, user) => records.archive(req.params.object, req.params.ref, req.query, user)],
  ['post', '/records/:object/:ref/restore', 'restore', (req, user) => records.restore(req.params.object, req.params.ref, req.body || {}, user)],
  ['get', '/agreements/:ref/notice', 'notice_prepare', (req, user) => notice.prepare(req.params.ref, req.query, user)],
  ['post', '/agreements/:ref/notice', 'notice_record', (req, user) => notice.record(req.params.ref, req.body || {}, user)],
  ['get', '/agreements/:ref/preview', 'preview', async (req, user) => utility.preview(req.params.ref, req.query, await costs(req.params.ref, req.query, user))],
  ['post', '/agreements/:ref/statements', 'statement_save', async (req, user) => utility.saveDraft(req.params.ref, req.body || {}, user, await costs(req.params.ref, req.body || {}, user))],
  ['post', '/statements/:ref/release', 'statement_release', async (req, user) => utility.release(req.params.ref, req.body || {}, user, await statementCosts(req.params.ref, user))],
  ['post', '/statements/:ref/cancel', 'statement_cancel', (req, user) => letterDiscard.cancel(req.params.ref, req.body || {}, user)],
  ['post', '/statements/:ref/items', 'statement_item_add', async (req, user) => items.add(req.params.ref, req.body || {}, user, await statementCosts(req.params.ref, user))],
  ['post', '/statements/:ref/items/:item', 'statement_item', async (req, user) => items.change(req.params.ref, req.params.item, req.body || {}, user, await statementCosts(req.params.ref, user))],
  ['delete', '/statements/:ref/items/:item', 'statement_item_remove', async (req, user) => items.remove(req.params.ref, req.params.item, { ...req.query, ...req.body }, user, await statementCosts(req.params.ref, user))],
  ['post', '/agreements/:ref/repairs', 'repair_decide', decideRepairs],
  ['post', '/statements/:ref/delivery', 'statement_delivery', (req, user) => delivery(req.params.ref, req.body || {}, user)],
  ['get', '/statements/:ref/letter', 'statement_letter', (req) => letter.status(req.params.ref)],
  ['post', '/statements/:ref/attachments', 'statement_attachments', (req, user) => letter.setAttachments(req.params.ref, req.body || {}, user)],
  ['post', '/statements/:ref/house-money', 'statement_read_house_money', async (req, user) => houseMoney.importRows(req.params.ref, req.body || {}, user, await statementCosts(req.params.ref, user))],
  ['post', '/statements/:ref/dispatch', 'statement_dispatch', (req, user) => letter.handOver(req.params.ref, req.body || {}, user)],
  ['post', '/letters/dispatch', 'statement_dispatch_year', (req, user) => letter.handOverYear(req.body || {}, user)],
  ['get', '/letter-template', 'letter_template', () => template.get()],
  ['post', '/letter-template', 'letter_template_save', (req, user) => template.save(req.body || {}, user)],
  ['get', '/document-templates', 'document_templates', (_req, user) => documents.templates(user)],
  ['get', '/agreements/:ref/document-fields', 'document_fields', (req, user) => documents.fields(req.params.ref, req.query, user)],
  ['post', '/agreements/:ref/documents', 'document_create', (req, user) => documents.create(req.params.ref, req.body || {}, user)],
  ['get', '/units/:ref/weg-account', 'weg_account', (req, user) => weg.suggestion(req.params.ref, req.query, user)],
  ['post', '/places/:ref/management-change', 'weg_change', (req, user) => weg.change(req.params.ref, req.body || {}, user)],
  ['post', '/movements/:ref/reverse', 'deposit_reverse', (req, user) => deposits.reverse(req.params.ref, req.body || {}, user)],
  ['post', '/settlements/:ref/reverse', 'deposit_settlement_reverse', (req, user) => deposits.reverseSettlement(req.params.ref, req.body || {}, user)],
  ['get', '/ledger', 'ledger_list', (req, user) => ledger.list(short(req, user))],
  ['get', '/ledger/:ref', 'ledger_account', (req) => ledger.account(req.params.ref, req.query)],
  ['post', '/ledger/run', 'ledger_run', (req, user) => ledgerRun.run(req.body || {}, user)],
  ['post', '/ledger/fetch', 'ledger_fetch', (req, user) => ledgerRun.fetchPayments(req.body || {}, user)],
  ['post', '/ledger/:ref/settings', 'ledger_start', (req, user) => ledgerSettings.save(req.params.ref, req.body || {}, user)],
  ['post', '/ledger/:ref/flags', 'ledger_flag', (req, user) => ledgerSettings.flag(req.params.ref, req.body || {}, user)],
  ['post', '/ledger/:ref/bookings', 'ledger_book', (req, user) => ledgerBookings.book(req.params.ref, req.body || {}, user)],
  ['post', '/ledger-bookings/:ref/cancel', 'ledger_cancel', (req, user) => ledgerBookings.cancel(req.params.ref, req.body || {}, user)],
  ['get', '/ledger-payments', 'ledger_payments', (req, user) => ledgerAssign.payments(short(req, user))],
  ['post', '/ledger-payments', 'ledger_payment', (req, user) => ledgerPayments.manual(req.body || {}, user)],
  ['post', '/ledger-payments/:ref/assign', 'ledger_assign', (req, user) => ledgerAssign.assign(req.params.ref, req.body || {}, user)],
  ['post', '/ledger-payments/:ref/release', 'ledger_release', (req, user) => ledgerAssign.release(req.params.ref, req.body || {}, user)],
  ['post', '/ledger-payments/:ref/cancel', 'ledger_payment_cancel', (req, user) => ledgerPayments.cancel(req.params.ref, req.body || {}, user)],
  ['get', '/ledger/:ref/payers', 'ledger_payers', (req) => ledgerAssign.payers(req.params.ref)],
  ['post', '/ledger/:ref/payers', 'ledger_payer_save', (req, user) => ledgerAssign.savePayer(req.params.ref, req.body || {}, user)],
  ['get', '/rent-steps', 'rent_steps', (req, user) => rentOverview.list(user, req.query)],
  ['get', '/rent-steps/preview', 'rent_reminder_preview', (req, user) => rentOverview.preview(req.query, user)],
  ['get', '/rent-steps/settings', 'rent_reminder_settings', () => rentSettings.get()],
  ['post', '/rent-steps/settings', 'rent_reminder_save', (req, user) => rentSettings.save(req.body || {}, user)],
  ['get', '/rent-adjustments', 'rent_adjustments', (req, user) => adjustView.list(short(req, user))],
  ['get', '/rent-adjustments/:ref', 'rent_adjustment', (req) => adjustView.detail(req.params.ref)],
  ['get', '/agreements/:ref/rent-development', 'rent_development', (req) => adjustView.development(req.params.ref)],
  ['post', '/agreements/:ref/rent-adjustments/calculate', 'rent_adjustment_calculate', (req) => adjust.calculation(req.params.ref, req.body || {}).calc],
  ['post', '/agreements/:ref/rent-adjustments', 'rent_adjustment_propose', (req, user) => adjustView.detail(adjust.propose(req.params.ref, req.body || {}, user).number)],
  ['post', '/rent-adjustments/run', 'rent_adjustment_run', (req, user) => adjustRun.runNow(req.body || {}, user)],
  ['post', '/rent-adjustments/:ref/discard', 'rent_adjustment_discard', async (req, user) => adjustView.detail((await adjustAnswer.discard(req.params.ref, req.body || {}, user)).number)],
  ['get', '/rent-values', 'rent_values', () => adjustValues.list()],
  ['get', '/link-targets', 'search_targets', (req, user) => other.targets(req.query, user)],
  ['get', '/suggestions', 'suggestions', (req, user) => other.suggestions(user, short(req, user).limit)],
  ['post', '/suggestions/take-over', 'take_over', (req, user) => other.takeOver(req.body || {}, user)],
];

/** Only for a person at the browser: there is no tool and no route for apps. */
const PERSON_ROUTES = [['post', '/standing-orders/:ref/confirm', null, (req, user) => payments.confirm(req.params.ref, req.body || {}, user)],
  // taking a notice back is for a person in the browser
  ['post', '/agreements/:ref/notice/withdraw', null, (req, user) => notice.withdraw(req.params.ref, req.body || {}, user)],
  // releasing the letter is for a person in the browser only
  ['post', '/statements/:ref/letter', null, (req, user) => letter.release(req.params.ref, req.body || {}, user)],
  // „bitte prüfen“ on a tenant account is answered by the person who looked
  ['post', '/ledger/:ref/confirm-notice', null, (req, user) => ledgerSettings.confirm(req.params.ref, req.body || {}, user)],
  // „Stimmt so“ to the values of a rent reminder: a person only
  ['post', '/rent-steps/confirm', null, (req, user) => rentOverview.confirm(req.body || {}, user)],
  // rent adjustments: releasing, sending, receipt, consent and entered values are for a person only
  ['get', '/rent-adjustments/:ref/preview', null, (req, user) => adjustSend.preview(req.params.ref, user)],
  ['get', '/rent-adjustments/:ref/outlook', null, (req) => adjustProgress.outlook(req.params.ref, req.query.received_on)],
  ['post', '/rent-adjustments/:ref/send', null, async (req, user) => adjustView.detail((await adjustSend.send(req.params.ref, req.body || {}, user)).number)],
  ['post', '/rent-adjustments/:ref/sent', null, (req, user) => adjustView.detail(adjustProgress.sent(req.params.ref, req.body || {}, user).number)],
  ['post', '/rent-adjustments/:ref/receipt', null, (req, user) => { const out = adjustProgress.receipt(req.params.ref, req.body || {}, user); return { ...adjustView.detail(out.number), warnings: out.warnings }; }],
  ['post', '/rent-adjustments/:ref/termination', null, async (req, user) => { const out = await adjustAnswer.termination(req.params.ref, req.body || {}, user); return { ...adjustView.detail(out.number), warnings: out.warnings }; }],
  ['post', '/rent-adjustments/:ref/rest-settled', null, (req, user) => adjustView.detail(adjustProgress.restSettled(req.params.ref, req.body || {}, user).number)],
  ['post', '/rent-adjustments/:ref/consent', null, (req, user) => adjustView.detail(adjustProgress.consent(req.params.ref, req.body || {}, user).number)],
  ['get', '/rent-adjustments/:ref/sent-back', null, (req, user) => adjustCorrect.takeBackSent(req.params.ref, user)],
  ['post', '/rent-adjustments/:ref/correct-sent', null, async (req, user) => adjustView.detail((await adjustCorrect.sent(req.params.ref, req.body || {}, user)).number)],
  ['post', '/rent-adjustments/:ref/correct-receipt', null, async (req, user) => { const out = await adjustCorrect.receipt(req.params.ref, req.body || {}, user); return { ...adjustView.detail(out.number), warnings: out.warnings || [] }; }],
  ['post', '/rent-adjustments/:ref/rest-reopen', null, (req, user) => adjustView.detail(adjustCorrect.restReopen(req.params.ref, req.body || {}, user).number)],
  ['post', '/rent-adjustments/:ref/undo', null, (req, user) => adjustView.detail(adjustProgress.undo(req.params.ref, req.body || {}, user).number)],
  ['post', '/agreements/:ref/rent-adjustments/settings', null, (req, user) => adjustValues.saveSetting(req.params.ref, req.body || {}, user)],
  ['post', '/rent-values', null, (req, user) => adjustValues.save(req.body || {}, user)]];

module.exports = { ROUTES, PERSON_ROUTES };
