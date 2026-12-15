'use strict';
/**
 * A mail attachment into a Drive folder (15.12.2026). Checked first (attachment, folder path, name clash), shown on a
 * card with the file name to edit, saved by the Google service after the click; the file never passes the model.
 */
const store = require('./store');
const gateway = require('./gateway');
const { publish } = require('./events');

const TOOL = 'zottel_file_attachment';
const INTERNAL = 'google_gmail_saveToDrive';
const DEFINITION = { type: 'function', function: { name: 'file_attachment', description: 'File an attachment of a mail into a Google Drive folder, e.g. an invoice into the folder of a property (get folderId from property_folder). Checks first and shows a card with folder and file name; it is saved after the person confirms.', parameters: { type: 'object', required: ['messageId', 'folderId', 'fileName'], properties: {
  messageId: { type: 'string', description: 'Message id from google_gmail_search or google_gmail_thread (not the subject)' },
  filename: { type: 'string', description: 'Which attachment, part of its name; needed when the mail has several' },
  folderId: { type: 'string', description: 'Drive id of the target folder' },
  fileName: { type: 'string', description: 'File name in Drive following the naming rule, extension is added' },
} } } };

const isFileAttachment = (tool) => tool === TOOL;
const isInternal = (name) => name === INTERNAL;
const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** → { content } when nothing waits, or null after the card is shown. */
async function propose(chat, email, call, args, lookOnly) {
  if (lookOnly) return { content: lookOnly };
  publish(chat.id, { type: 'tool', state: 'start', name: TOOL, action: false });
  const raw = await gateway.callTool(email, INTERNAL, { messageId: String(args.messageId || ''), filename: String(args.filename || ''), folderId: String(args.folderId || ''), fileName: String(args.fileName || ''), check: true, format: 'json' }).catch((e) => `Fehler: ${e.message}`);
  const info = parse(raw);
  if (!info?.folderId) { publish(chat.id, { type: 'tool', state: 'failed', name: TOOL, action: false }); return { content: String(raw).startsWith('Fehler') ? String(raw) : `Fehler: ${String(raw).slice(0, 400)}` }; }
  publish(chat.id, { type: 'tool', state: 'done', name: TOOL, action: false });
  const shown = { attachment: info.attachment, mail: [info.subject, info.from].filter(Boolean).join(' · '), folder: info.folder, name: info.fileName, _messageId: String(args.messageId), _filename: info.attachment, _folderId: info.folderId };
  const card = store.addCard(chat.id, { tool: TOOL, args: shown, toolCallId: call.id, hint: info.exists ? 'Diese Datei gibt es im Ordner schon. Mit „Name ändern“ einen anderen Namen wählen, sonst entsteht eine zweite Datei.' : null });
  publish(chat.id, { type: 'card', card: store.cardById(card.id) });
  return null;
}

/** Only the file name can be changed on the card. */
function editable(card, edits) {
  const name = typeof edits?.name === 'string' ? edits.name.trim().slice(0, 200) : '';
  return name && name !== card.args.name ? { name } : null;
}

async function save(email, card) {
  const a = card.args;
  return gateway.callTool(email, INTERNAL, { messageId: a._messageId, filename: a._filename, folderId: a._folderId, fileName: a.name });
}

module.exports = { TOOL, DEFINITION, propose, editable, save, isFileAttachment, isInternal };
