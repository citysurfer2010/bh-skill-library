'use strict';
/** google_gmail_search: the hits of one page, or of all pages (last line "Nächste Seite: <token>"). */
const gateway = require('./gateway');

const PAGE = 25;
const MAX_PAGES = 40;

/** "ID: <id> | Von: … | Betreff: … | <date> | Thread: …" lines of google_gmail_search; a hit without details is only "ID: <id>". */
function mailsOf(text) {
  return String(text || '').split('\n').map((l) => /^ID:\s*([\w-]+)\s*(?:$|\|\s*Von:\s*(.*?)\s*\|\s*Betreff:\s*(.*?)\s*\|)/.exec(l)).filter(Boolean).map((m) => ({ id: m[1], from: m[2] || '', subject: m[3] || '' }));
}

/** → { mails, complete } */
async function all(email, query) {
  const mails = []; let pageToken;
  for (let page = 0; page < MAX_PAGES; page++) {
    const text = String(await gateway.callTool(email, 'google_gmail_search', { query, maxResults: PAGE, ...(pageToken ? { pageToken } : {}) }));
    mails.push(...mailsOf(text));
    pageToken = /^Nächste Seite:\s*(\S+)$/.exec(text.trimEnd().split('\n').pop())?.[1];
    if (!pageToken) break;
  }
  return { mails, complete: !pageToken };
}

module.exports = { mailsOf, all };
