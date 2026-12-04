'use strict';
const { apiErr, gapiJSON, ok } = require('../../lib/gapi.js');

const USERS = 'https://gmail.googleapis.com/gmail/v1/users/me';
const SCAN = 40; const TOP = 5;

/** "Eva Lindner" <eva@x.de>, b@y.de → [{ name, email }]; commas inside quoted names do not split. */
function addresses(header) {
  return (String(header || '').match(/(?:"[^"]*"|[^,"])+/g) || []).map((part) => {
    const m = /^\s*"?([^"<]*?)"?\s*<([^>\s]+@[^>\s]+)>\s*$/.exec(part) || /^\s*()([^\s<>,]+@[^\s<>,]+)\s*$/.exec(part);
    return m ? { name: m[1].trim(), email: m[2].toLowerCase() } : null;
  }).filter(Boolean);
}

/** Pure: who matches every word of the name, most frequent first. */
function rank(headers, query) {
  const words = String(query).toLowerCase().split(/\s+/).filter(Boolean);
  const hits = new Map();
  for (const { value, date } of headers) {
    for (const a of addresses(value)) {
      if (!words.every((w) => `${a.name} ${a.email}`.toLowerCase().includes(w))) continue;
      const h = hits.get(a.email) || { name: a.name, email: a.email, count: 0, last: '' };
      h.count += 1; if (a.name && !h.name) h.name = a.name; if (date > h.last) h.last = date;
      hits.set(a.email, h);
    }
  }
  return [...hits.values()].sort((a, b) => b.count - a.count || b.last.localeCompare(a.last)).slice(0, TOP);
}

module.exports = { name: 'gmail.findAddress', description: 'Finds the email address of a person by name from the mails sent to or received from them (instead of an address book). Never guess an address; ask if nothing is found.', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Name or part of it, e.g. "Eva Lindner" or "Oma"' } }, required: ['name'] },
  addresses, rank,
  handler: async ({ name }) => {
  const words = String(name || '').replace(/["()]/g, ' ').trim();
  if (!words) return ok('[]');
  const q = `from:(${words}) OR to:(${words}) OR cc:(${words})`;
  const r = await gapiJSON('GET', `${USERS}/messages?q=${encodeURIComponent(q)}&maxResults=${SCAN}`);
  if (r.status !== 200) return apiErr('gmail.findAddress', r.status, r.data);
  const headers = [];
  await Promise.all((r.data.messages || []).map(async (m) => {
    const d = await gapiJSON('GET', `${USERS}/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc`);
    if (d.status !== 200) return;
    const date = new Date(Number(d.data.internalDate || 0)).toISOString().slice(0, 10);
    for (const h of d.data.payload?.headers || []) headers.push({ value: h.value, date });
  }));
  return ok(JSON.stringify(rank(headers, words)));},
};
