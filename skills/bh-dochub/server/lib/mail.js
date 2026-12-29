'use strict';
/** The mails of DocHub in the person's Gmail. Only the exact sender counts. */
const { io, google } = require('./io.js');

const SENDER = 'no-reply@dochub.com';
const API = 'https://gmail.googleapis.com/gmail/v1/users/me/messages';

function fromDocHub(headers) {
  const from = String(headers.from || '').replace(/"(?:\\.|[^"\\])*"/g, '').trim().toLowerCase();
  const address = from.match(/^[^<>,@]*<\s*([^<>\s]+)\s*>$/)?.[1] || from;
  return address === SENDER && !/dmarc=fail/i.test(headers['authentication-results'] || '');
}

function parse(msg) {
  const headers = {};
  for (const h of msg.payload?.headers || []) headers[h.name.toLowerCase()] ||= h.value;
  if (!fromDocHub(headers)) return null;
  const m = String(headers.subject || '').match(/^\s*(ACTION NEEDED|FINALIZED):\s*(.+?)\s*$/);
  if (!m) return null;
  const pdfs = io.attachments(msg.payload).filter((a) => /\.pdf$/i.test(a.filename) || a.mimeType === 'application/pdf');
  const subject = m[2].replace(/\s*(…|\.\.\.)?\s*(and|und) \d+ (others?|more|weitere).*$/i, '');
  return { id: msg.id, state: m[1] === 'FINALIZED' ? 'done' : 'waiting', subject, at: new Date(Number(msg.internalDate)), pdfs };
}

const get = async (id) => {
  if (!/^[\w-]{4,64}$/.test(String(id))) throw new Error('Ungültige messageId');
  return google('GET', `${API}/${id}?format=full`);
};

/** → DocHub mails of the last days, newest first. */
async function list(days = 90) {
  const query = `from:${SENDER} newer_than:${Math.min(Math.max(Number(days) || 90, 1), 365)}d`;
  const found = (await google('GET', `${API}?q=${encodeURIComponent(query)}&maxResults=60`)).messages || [];
  const out = [];
  for (let i = 0; i < found.length; i += 8) out.push(...await Promise.all(found.slice(i, i + 8).map((m) => get(m.id))));
  return out.map(parse).filter(Boolean).sort((a, b) => b.at - a.at);
}

const one = async (id) => parse(await get(id));

async function bytes(messageId, attachment) {
  const data = await google('GET', `${API}/${messageId}/attachments/${attachment.attachmentId}`);
  return Buffer.from(String(data.data || ''), 'base64url');
}

module.exports = { list, one, bytes, fromDocHub };
