'use strict';
/**
 * gmail.setLabels (21.12.2026): put or take own labels of a mail by name. Missing ones (with their parent, „DMS“ of „DMS/Abgelegt“)
 * are made. Only labels of the person: the ones of Gmail (inbox, unread, trash …) are refused, so this never archives, deletes or marks read.
 */
const { apiErr, err, gapiJSON, okJson } = require('../../lib/gapi.js');

const USERS = 'https://gmail.googleapis.com/gmail/v1/users/me';
const key = (s) => String(s).normalize('NFC').toLowerCase();
const names = (v) => [...new Map([].concat(v || []).map((n) => String(n).normalize('NFC').trim()).filter(Boolean).map((n) => [key(n), n])).values()];
const fail = (status, data) => Object.assign(new Error('gmail'), { status, data });

async function labelMap() {
  const r = await gapiJSON('GET', `${USERS}/labels`);
  if (r.status !== 200) throw fail(r.status, r.data);
  return new Map((r.data.labels || []).map((l) => [key(l.name), l]));
}

/** The label of this name, made when missing; 409 = someone else was faster */
async function ensure(map, name) {
  if (map.has(key(name))) return map.get(key(name));
  const r = await gapiJSON('POST', `${USERS}/labels`, { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' });
  if (r.status === 200) { map.set(key(name), { ...r.data, type: 'user' }); return r.data; }
  if (r.status === 409) { const fresh = await labelMap(); if (fresh.has(key(name))) { map.set(key(name), fresh.get(key(name))); return fresh.get(key(name)); } }
  throw fail(r.status, r.data);
}

module.exports = {
  name: 'gmail.setLabels',
  description: 'Adds and removes own labels of a mail by name (e.g. "DMS/Abgelegt"), creating missing ones. Without messageId it only makes sure the labels in add exist. Labels of Gmail itself (inbox, unread, trash) are refused. Returns JSON { added, removed }.',
  inputSchema: { type: 'object', properties: { messageId: { type: 'string' }, add: { type: 'array', items: { type: 'string' } }, remove: { type: 'array', items: { type: 'string' } } } },
  handler: async ({ messageId, add, remove }) => {
    const wanted = names(add); const unwanted = names(remove);
    if (messageId && !/^[\w-]{4,64}$/.test(String(messageId))) return err('messageId ist ungültig.');
    if (wanted.some((n) => n.length > 200 || n.split('/').some((p) => !p.trim()))) return err('Ungültiger Label-Name.');
    try {
      const map = await labelMap();
      const system = [...wanted, ...unwanted].find((n) => map.get(key(n))?.type === 'system');
      if (system) return err(`„${system}“ ist ein Label von Gmail selbst und wird hier nicht geändert.`);
      const ids = [];
      for (const name of wanted) {
        const parts = name.split('/');
        for (let i = 1; i < parts.length; i++) await ensure(map, parts.slice(0, i).join('/'));
        ids.push((await ensure(map, name)).id);
      }
      if (!messageId) return okJson({ added: [], removed: [] });
      const gone = unwanted.filter((n) => map.has(key(n)) && !wanted.some((w) => key(w) === key(n)));
      if (ids.length || gone.length) {
        const r = await gapiJSON('POST', `${USERS}/messages/${messageId}/modify`, { addLabelIds: ids, removeLabelIds: gone.map((n) => map.get(key(n)).id) });
        if (r.status !== 200) return apiErr('gmail.setLabels', r.status, r.data);
      }
      return okJson({ added: wanted, removed: gone });
    } catch (e) {
      if (e.status) return apiErr('gmail.setLabels', e.status, e.data);
      throw e;
    }
  },
};
