'use strict';
/** What makes a call show its card although it would otherwise run at once: others' text, case text, work for the developer. */
const store = require('./store');
const gateway = require('./gateway');
const { BOARD } = require('./tool-policy');

// Text others wrote: after reading it in this task, a trusted action still shows its card (as in Buddy, 06.12.2026).
const FOREIGN = /^(google_gmail|google_drive|google_docs|google_sheets|web|browser|icloud_mail|nas|files)_/;
// Cases can carry such text too, but not the person's own additions to the board (types, create, sub case, comment).
// After reading them the board stays without a card, every other action gets one (22.12.2026).
// properties_related (BH Immobilien) repeats the titles of the cases of a flat.
const CASE_TEXT = /^(cases_(?!(types|create|createSub|comment)$)|properties_related$)/;
/** Was a tool of this kind read since the person's last message? A batch names its tools in "## name" lines. */
function wasRead(chat, pattern) {
  const list = store.activeMessages(chat.id); const since = list.findLastIndex((m) => m.role === 'user');
  return list.slice(since + 1).some((m) => m.role === 'tool' && [m.tool_name || '', ...[...m.content.matchAll(/^## (\S+)$/gm)].map((x) => x[1])].some((n) => pattern.test(n)));
}
const readForeign = (chat) => wasRead(chat, FOREIGN);

/** Work for the development agent always shows its card, also when trusted or inherited from the main case. */
async function forAgent(email, name, args) {
  if (!BOARD.has(name) && name !== 'cases_update') return false;
  if (args.assignee_kind) return args.assignee_kind === 'agent';
  const ref = name === 'cases_create' ? args.parent : args.number;
  if (!ref) return false;
  // unknown counts as the agent's: better one card too many
  try { return JSON.parse(await gateway.callTool(email, 'cases_get', { number: ref })).assignee_kind === 'agent'; } catch { return true; }
}

module.exports = { CASE_TEXT, wasRead, readForeign, forAgent };
