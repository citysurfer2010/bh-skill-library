'use strict';
/**
 * Cards for what DocHub sends to other people. Without confirm the call is a preview and runs like reading. With confirm
 * a card shows the preview the server gives now: title, recipients, subject and text. Nothing on it comes from the
 * assistant and nothing can be edited; the check value on the card is the one of exactly that preview.
 */
const gateway = require('./gateway');

const GATED = /^dochub_(send|remind|void)$/;
const isGated = (name) => GATED.test(String(name));
const isPreview = (args) => args === undefined || args === null || typeof args === 'object' && !Array.isArray(args) && args.confirm !== true;
const own = (args) => Object.fromEntries(Object.entries(args || {}).filter(([k]) => !k.startsWith('_') && k !== 'confirm' && k !== 'check'));

/** → { args } for the card, or { error } when there is no preview to show. */
async function cardArgs(email, name, args) {
  const asked = own(args);
  let text;
  try { text = await gateway.callTool(email, name, asked); } catch (e) { return { error: `Fehler: ${e.message}` }; }
  const check = text.match(/check:"([0-9a-f]{16})"\.?\s*$/)?.[1];
  if (!check) return { error: `Fehler: Es gibt keine Vorschau, deshalb keine Karte. ${text.slice(0, 500)}` };
  // Only the last line is the server's own: the same words inside the message are sent and have to be seen.
  const preview = text.trimEnd().split('\n').slice(0, -1).join('\n');
  return { args: { ...asked, confirm: true, check, _preview: preview } };
}

/** What goes to the gateway: without what only the card needs. */
const callArgs = (args) => Object.fromEntries(Object.entries(args).filter(([k]) => !k.startsWith('_')));

module.exports = { isGated, isPreview, cardArgs, callArgs };
