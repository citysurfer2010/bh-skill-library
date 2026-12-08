'use strict';
/**
 * Senders for letters, kept by the family on the server (DATA_DIR/letter-senders.json, not in git):
 * [{ name, address: [lines], email, phone, users: [login e-mails for whom this is the default] }].
 */
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR } = require('./config');

const FILE = () => path.join(DATA_DIR, 'letter-senders.json');

function all() {
  try { const list = JSON.parse(fs.readFileSync(FILE(), 'utf8')); return Array.isArray(list) ? list.filter((s) => s && s.name) : []; } catch { return []; }
}

/** Prompt lines; the person's own entry first and marked as default. */
function forPrompt(email) {
  const list = all(); if (!list.length) return '';
  const mine = (s) => (s.users || []).map((u) => String(u).toLowerCase()).includes(String(email).toLowerCase());
  const sorted = [...list.filter(mine), ...list.filter((s) => !mine(s))];
  return sorted.map((s) => `- ${s.name}${mine(s) ? ' (default for this user)' : ''}: ${(s.address || []).join(', ')}; phone ${s.phone || '-'}; e-mail ${s.email || '-'}`).join('\n');
}

module.exports = { all, forPrompt, FILE };
