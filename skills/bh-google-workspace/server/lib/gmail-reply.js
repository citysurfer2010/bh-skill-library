'use strict';
/** Answering inside a conversation: thread, reference headers and the quoted mail below the text. */
const { gapiJSON } = require('./gapi.js');
const { extractBody } = require('./gmail-helpers.js');
const { plainText } = require('./gmail-thread.js');

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const oneLine = (s) => String(s || '').replace(/[\r\n]+\s*/g, ' ').trim();

function contextOf(msg) {
  const h = {};
  for (const x of msg.payload?.headers || []) h[x.name.toLowerCase()] = x.value;
  const id = oneLine(h['message-id']);
  const when = new Date(Number(msg.internalDate || 0));
  const part = (o) => new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Berlin', ...o }).format(when);
  return {
    threadId: msg.threadId,
    headers: id ? { 'In-Reply-To': id, References: [oneLine(h.references), id].filter(Boolean).join(' ') } : {},
    intro: `Am ${part({ day: '2-digit', month: '2-digit', year: 'numeric' })} um ${part({ hour: '2-digit', minute: '2-digit' })} schrieb ${oneLine(h.from) || 'Unbekannt'}:`,
    quoted: plainText(extractBody(msg.payload)).replace(/\r/g, '').trim(),
  };
}

const withQuote = (body, c, html) => (html
  ? `${body}<br><br><div>${escapeHtml(c.intro)}</div><blockquote style="margin:0 0 0 8px;padding-left:8px;border-left:1px solid #ccc">${escapeHtml(c.quoted).replace(/\n/g, '<br>')}</blockquote>`
  : `${body}\n\n${c.intro}\n${c.quoted.split('\n').map((l) => `> ${l}`).join('\n')}`);

/** → { threadId, headers, body } or { status, data } when the mail cannot be read. */
async function replyTo(messageId, body, html) {
  const r = await gapiJSON('GET', `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`);
  if (r.status !== 200) return { status: r.status, data: r.data };
  const c = contextOf(r.data);
  return { threadId: c.threadId, headers: c.headers, body: withQuote(body, c, html) };
}

module.exports = { replyTo, contextOf, withQuote };
