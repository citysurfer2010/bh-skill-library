'use strict';
/** Mail cards are a composer: what the person sees there, formatted, is exactly what is sent. */
const { sanitize, fromText, toText, looksHtml } = require('./mail-html');

const COMPOSER = new Set(['google_gmail_send', 'google_gmail_createDraft']);
const MAX_BODY = 60_000;
const ADDRESS = /^(?:[^<>@,;]*<[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+>|[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+)$/;
const isComposer = (tool) => COMPOSER.has(tool);
const isDraft = (tool) => /_sendDraft$/.test(tool);
const isMail = (tool) => isComposer(tool) || isDraft(tool);
// "Schreib eine Mail" means a mail with a Senden button, not a draft to finish in Gmail (Matti 08.12.2026).
const DRAFT_WISH = /entwurf|entwürfe|draft|vorbereit|nicht (ab)?senden|noch nicht schicken/i;
const preferSend = (tool, userText) => (tool === 'google_gmail_createDraft' && !DRAFT_WISH.test(String(userText || '')) ? 'google_gmail_send' : tool);
const MAX_KEYS = 20;
const keyOf = (a, i) => a.key || `a${i}`;
/** Attachment keys from the card: existing ones, d<index> for a stored draft, f:<id> for added files. */
function keys(value) {
  try { const list = JSON.parse(value); return Array.isArray(list) && list.every((k) => typeof k === 'string') ? list.slice(0, MAX_KEYS) : null; } catch { return null; }
}
const added = (list, files) => list.filter((k) => k.startsWith('f:')).map((k) => files.find((f) => `f:${f.id}` === k)).filter(Boolean).map((f) => ({ key: `f:${f.id}`, filename: f.name, mimeType: f.mime, fileRef: f.id }));
const oneLine = (s) => String(s ?? '').replace(/[\r\n]+\s*/g, ' ').trim();

/** Commas inside quoted names do not separate addresses. */
const split = (s) => (oneLine(s).match(/(?:"[^"]*"|[^,;"])+/g) || []).map((x) => x.trim()).filter(Boolean);
const badAddress = (s) => split(s).find((a) => !ADDRESS.test(a.replace(/"[^"]*"/g, 'x')));

/** HTML from the model or the composer is only cleaned, never escaped twice; plain text becomes paragraphs. */
function bodyHtml(args) {
  if (!args.html) return fromText(args.body);
  const body = String(args.body || '');
  return sanitize(looksHtml(body) || !body.includes('\n') ? body : body.trim().split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join(''));
}
// Everything a mail card sends is visible on it. Other arguments (for example another reply address) are dropped.
const KEPT = ['to', 'cc', 'bcc', 'subject', 'body', 'html', 'replyToMessageId', 'threadId', 'attachments'];
const source = (a) => (a.fileRef ? 'neu' : a.driveFileId ? 'aus Google Drive' : a.localPath ? `Datei: ${a.localPath}` : '');
const fileList = (args) => (Array.isArray(args.attachments) ? args.attachments.map((a, i) => ({ key: keyOf(a, i), name: a.filename || 'Datei', source: source(a), open: !!(a.fileRef || a.driveFileId) })) : []);
const view = (card) => (isComposer(card.tool) ? { html: bodyHtml(card.args || {}), files: fileList(card.args || {}) } : null);

/** → a message for the person, or null. */
function problem(edits) {
  if (!edits || typeof edits !== 'object') return null;
  if (Object.values(edits).some((v) => typeof v !== 'string')) return 'Ungültige Angaben';
  if (edits.body?.length > MAX_BODY) return 'Die E-Mail ist zu lang';
  if (edits.attachments !== undefined && !keys(edits.attachments)) return 'Ungültige Anhänge';
  if (edits.to !== undefined && !split(edits.to).length) return 'Es fehlt eine Adresse im Feld „An“';
  const bad = ['to', 'cc', 'bcc'].map((k) => badAddress(edits[k] || '')).find(Boolean);
  return bad ? `Diese Adresse stimmt nicht: ${bad}` : null;
}

/** The arguments that are really sent: body always as cleaned HTML. */
function compose(args, edits = {}, files = []) {
  const out = Object.fromEntries(KEPT.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
  for (const k of ['to', 'cc', 'bcc', 'subject']) if (typeof edits[k] === 'string') { if (oneLine(edits[k]) || k === 'subject') out[k] = k === 'subject' ? oneLine(edits[k]) : split(edits[k]).join(', '); else delete out[k]; }
  out.body = typeof edits.body === 'string' ? sanitize(edits.body) : bodyHtml(args);
  out.html = true;
  const list = typeof edits.attachments === 'string' ? keys(edits.attachments) : null;
  if (list) {
    const kept = (args.attachments || []).map((a, i) => ({ ...a, key: keyOf(a, i) })).filter((a) => list.includes(a.key));
    out.attachments = [...kept, ...added(list, files).filter((f) => !kept.some((k) => k.key === f.key))];
    if (!out.attachments.length) delete out.attachments;
  }
  return out;
}

/** Changes to a stored draft: kept until it is sent, then written into the draft first. */
function composeDraft(edits, files = []) {
  const draft = compose({}, edits, files); const list = keys(edits.attachments) || [];
  return { ...draft, keep: list.filter((k) => /^d\d+$/.test(k)).map((k) => Number(k.slice(1))), attachments: added(list, files) };
}

/** Before the gateway call: added files get their content, card-only fields go. */
function materialize(args, dataOf) {
  if (!Array.isArray(args.attachments)) return args;
  const attachments = args.attachments.map(({ key, fileRef, ...a }) => (fileRef ? { filename: a.filename, mimeType: a.mimeType, content: dataOf(fileRef)?.toString('base64') || '' } : a));
  return { ...args, attachments };
}

const summary = (args) => [['An', args.to], ['Kopie', args.cc], ['Blindkopie', args.bcc], ['Betreff', args.subject], ['Anhänge', (args.attachments || []).map((a) => a.filename).join(', ')]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).concat('', toText(args.body)).join('\n').slice(0, 4000);

/** A reply without the mail it answers would look like a new mail. */
const lacksReply = (tool, args) => isComposer(tool) && /^\s*(re|aw|antw)\s*:/i.test(args.subject || '') && !args.replyToMessageId;
const REPLY_MISSING = 'Fehler: Für eine Antwort fehlt replyToMessageId (ID der Mail, auf die geantwortet wird, aus thread oder search). Rufe das Werkzeug damit noch einmal auf.';

module.exports = { keyOf, preferSend, isDraft, composeDraft, materialize, keys, isMail, isComposer, view, problem, compose, summary, lacksReply, REPLY_MISSING };
