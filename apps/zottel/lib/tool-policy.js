'use strict';
const dochub = require('./dochub-card');
/** Reading runs at once, anything else needs a confirmation card. Unknown tools count as writing. */
const WRITE = /(^|_)(create|update|delete|remove|send|set|add|move|trash|share|merge|close|play|power|write|upload|copy|append|clear|modify|draft|reply|forward|new|save|start|stop|run|execute|insert|rename|mark|label|batch|replace|respond|accept|decline|connect|disconnect|login|reset|revoke|publish|post|volume|key|remote|mood|radio|press|open|home|show|style|duplicate|mirror|refresh|answer|layout|keep|highlights|cancel)(_|$)/;
const READ = /(^|_)(list|get|search|read|find|status|info|upcoming|rooms|board|departures|stops|alerts|calendars|events|folders|day|days|radar|describe|export|query|fetch|preview|usage|shares|today|lookup|download|extract|metadata|health|state|requests|manifest|tabs|range|cells|text|me|profile|thread|attachment|on_this_day|contacts_search|balance|price|jobs|job)(_|$)/;
// Reading tools whose name has no reading verb.
const ALSO_READ = new Set(['cases_types', 'cases_actions', 'cases_proposals', ...['notice_prepare', 'schema', 'overview', 'portfolio', 'unit', 'place', 'related', 'suggestions', 'weg_account', 'statement_letter', 'letter_template', 'document_templates', 'document_fields'].map((n) => `properties_${n}`)]);

// Google writes listEvents, others list_events: both become list_events.
const words = (name) => String(name).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
// Some reading tools can also store a file or read one from the server. With such a parameter they are no longer just reading.
const FILES = /(^|_)(save|dest|destination|target|out|output|local|file|dir)_?(path|dir|file|folder)$|_dir$|^dir$/;
const touchesFiles = (args) => Object.entries(args && typeof args === 'object' ? args : {}).some(([k, v]) => v && FILES.test(words(k)));
// Reading a draft is reading, although "draft" alone means writing one.
// A DocHub call without confirm only returns a preview, so it runs like reading (dochub-card.js).
const isSafe = (name, args) => dochub.isGated(name) ? dochub.isPreview(args) : !WRITE.test(words(name).replace(/_get_draft$/, '_get')) && (ALSO_READ.has(String(name)) || READ.test(words(name))) && !/_to_(dir|file|folder)$/.test(words(name)) && !touchesFiles(args);

/**
 * Work inside the person's own Drive runs without a card: creating, editing, renaming, uploading, copying and moving
 * Docs, Sheets, Slides and files. Drive keeps the versions, nothing leaves the account (Matti 20.12.2026: about 40 cards
 * for letters and text edits in one task). Deleting, sharing and anything sent stays on a card.
 */
const OWN = /^google_(drive|docs|sheets|slides)_/;
const OUTWARD = /(^|_)(delete|trash|remove|share|unshare|permission|permissions|access|transfer|publish|send|mail|email|invite|empty)(_|$)/;
// A sharing request hides in arguments too (for example an address to share with).
const SHARE_ARGS = /^(email|emails|email_address|share_with|role|permission|permissions|anyone|transfer_ownership)$/;
// Adding to the own board (BH Vorgänge) is internal work too: nothing leaves the house, every step is in the history.
// Changing, linking and deleting stay on a card. Work for the development agent always does (tool-run.js, forAgent).
const BOARD = new Set(['cases_create', 'cases_createSub', 'cases_comment']);
// A document from our template is a new Google Doc in the own Drive; nothing is sent.
const FROM_TEMPLATE = 'properties_document_create';
const isOwnWork = (name, args) => name === FROM_TEMPLATE || BOARD.has(String(name)) && args?.assignee_kind !== 'agent' || OWN.test(String(name)) && !OUTWARD.test(words(name)) && !Object.keys(args && typeof args === 'object' ? args : {}).some((k) => SHARE_ARGS.test(words(k)));

// Never without a card, also when the person chose "immer erlauben": a cancelled settlement or a reversed deposit booking or settlement cannot be taken back.
// In BH Immobilien also what decides about money or leaves the house, and every write to an entry with money or an account.
const CARD_NAMES = new Set(['statement_cancel', 'deposit_reverse', 'deposit_settlement_reverse', 'repair_decide', 'weg_change', 'statement_release', 'statement_dispatch', 'notice_record'].map((n) => `properties_${n}`));
// DocHub: these reach other people (signature request, reminder, withdrawal).
for (const n of ['send', 'remind', 'void']) CARD_NAMES.add(`dochub_${n}`);
const MONEY = new Set(['bank_account', 'account_assignment', 'charge', 'tax_notice', 'contract', 'standing_order', 'standing_order_item', 'term', 'deposit', 'deposit_movement', 'deposit_claim', 'deposit_settlement']);
const ALWAYS_CARD = {
  has: (name, args) => CARD_NAMES.has(name) || /^properties_(create|update)$/.test(name) && [args?.object, ...Object.keys(args?.children || {})].some((o) => MONEY.has(o)),
};

module.exports = { isSafe, isOwnWork, words, BOARD, ALWAYS_CARD };
