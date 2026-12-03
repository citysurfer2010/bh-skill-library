'use strict';
/** A whole conversation as compact text: newest first, without quoted older mails, within one tool result. */
const { extractBody, listAttachments } = require('./gmail-helpers.js');

const PER_MESSAGE = 4000;
const TOTAL = 14_000;
const ENTITIES = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };

function plainText(body) {
  if (!/<(html|body|div|p|br|table|span)[\s>/]/i.test(body)) return body;
  return body.replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<(br|\/p|\/div|\/tr|\/li|\/h\d)[^>]*>/gi, '\n').replace(/<[^>]+>/g, '')
    .replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (e) => ENTITIES[e]);
}

const INTRO = /^\s*(On|Am)\s.*\b(wrote|schrieb)\b.*:?\s*$|^[^\n]*@[^\n]*\bschrieb\b[^\n]*:?\s*$/;

// Quotes: lines starting with ">" and the introduction right above them. Text below a quote stays (inline answers).
function withoutQuotes(text) {
  const out = [];
  for (const line of text.replace(/\r/g, '').split('\n')) {
    if (!/^\s*>/.test(line)) { out.push(line); continue; }
    while (out.length && !out.at(-1).trim()) out.pop();
    const n = [1, 2, 3].find((k) => INTRO.test(out.slice(-k).join(' ')));
    if (n) out.length -= n;
  }
  // A mail that consists of quoted lines only keeps them.
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() || text.trim();
}

function formatOne(msg) {
  const h = {};
  for (const x of msg.payload?.headers || []) h[x.name.toLowerCase()] = x.value;
  const full = withoutQuotes(plainText(extractBody(msg.payload)));
  const body = full.length > PER_MESSAGE ? `${full.slice(0, PER_MESSAGE)}\n[gekürzt, vollständig mit gmail.get]` : full;
  const att = listAttachments(msg.payload).map((a) => `- ${a.filename} (${a.mimeType}) attachmentId: ${a.attachmentId}`);
  return `### ${h.date || '?'}\nID: ${msg.id}\nVon: ${h.from || '?'}\nAn: ${h.to || '?'}${h.cc ? `\nCc: ${h.cc}` : ''}\nBetreff: ${h.subject || '(kein Betreff)'}\n\n${body}${att.length ? `\n\nAnhänge:\n${att.join('\n')}` : ''}`;
}

function formatThread(thread) {
  const messages = [...(thread.messages || [])].sort((a, b) => Number(b.internalDate || 0) - Number(a.internalDate || 0));
  const parts = []; let size = 0;
  for (const m of messages) {
    const text = formatOne(m);
    if (parts.length && size + text.length > TOTAL) break;
    parts.push(text); size += text.length;
  }
  const rest = messages.length - parts.length;
  return `${messages.length} Nachricht(en) im Verlauf, neueste zuerst.\n\n${parts.join('\n\n')}${rest ? `\n\n[${rest} ältere Nachricht(en) weggelassen: ${messages.slice(parts.length).map((m) => m.id).join(', ')}]` : ''}`;
}

module.exports = { formatThread, withoutQuotes, plainText };
