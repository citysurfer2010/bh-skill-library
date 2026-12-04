'use strict';
/** Mail cards are a composer: what the person sees there, formatted, is exactly what is sent. */
const { sanitize, fromText, toText, looksHtml } = require('./mail-html');

const COMPOSER = new Set(['google_gmail_send', 'google_gmail_createDraft']);
const MAX_BODY = 60_000;
const ADDRESS = /^(?:[^<>@,;]*<[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+>|[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+)$/;
const isComposer = (tool) => COMPOSER.has(tool);
const isMail = (tool) => isComposer(tool) || /_sendDraft$/.test(tool);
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
const view = (card) => (isComposer(card.tool) ? { html: bodyHtml(card.args || {}) } : null);

/** → a message for the person, or null. */
function problem(edits) {
  if (!edits || typeof edits !== 'object') return null;
  if (Object.values(edits).some((v) => typeof v !== 'string')) return 'Ungültige Angaben';
  if (edits.body?.length > MAX_BODY) return 'Die E-Mail ist zu lang';
  if (edits.to !== undefined && !split(edits.to).length) return 'Es fehlt eine Adresse im Feld „An“';
  const bad = ['to', 'cc', 'bcc'].map((k) => badAddress(edits[k] || '')).find(Boolean);
  return bad ? `Diese Adresse stimmt nicht: ${bad}` : null;
}

/** The arguments that are really sent: body always as cleaned HTML. */
function compose(args, edits = {}) {
  const out = Object.fromEntries(KEPT.filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
  for (const k of ['to', 'cc', 'bcc', 'subject']) if (typeof edits[k] === 'string') { if (oneLine(edits[k]) || k === 'subject') out[k] = k === 'subject' ? oneLine(edits[k]) : split(edits[k]).join(', '); else delete out[k]; }
  out.body = typeof edits.body === 'string' ? sanitize(edits.body) : bodyHtml(args);
  out.html = true;
  return out;
}

const summary = (args) => [['An', args.to], ['Kopie', args.cc], ['Blindkopie', args.bcc], ['Betreff', args.subject]].filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).concat('', toText(args.body)).join('\n').slice(0, 4000);

/** A reply without the mail it answers would look like a new mail. */
const lacksReply = (tool, args) => isComposer(tool) && /^\s*(re|aw|antw)\s*:/i.test(args.subject || '') && !args.replyToMessageId;
const REPLY_MISSING = 'Fehler: Für eine Antwort fehlt replyToMessageId (ID der Mail, auf die geantwortet wird, aus thread oder search). Rufe das Werkzeug damit noch einmal auf.';

module.exports = { isMail, isComposer, view, problem, compose, summary, lacksReply, REPLY_MISSING };
