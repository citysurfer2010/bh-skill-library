'use strict';
/** Language model, only through the gateway of the platform (pattern apps/zottel/lib/llm.js). Answers are JSON and never trusted. */
const fs = require('fs');

const URL_LLM = 'http://llm-gateway:18790/v1/chat/completions';

async function realChat(system, user) {
  const token = fs.readFileSync(process.env.BH_GATEWAY_TOKEN_FILE || '/etc/devbox/llm/token', 'utf8').trim();
  const res = await fetch(URL_LLM, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(90_000),
    body: JSON.stringify({ model: 'tier:balanced', response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }),
  });
  if (!res.ok) throw new Error(`LLM-Gateway antwortet ${res.status}`);
  return (await res.json()).choices?.[0]?.message?.content || '';
}

let chat = realChat;
const setChat = (fn) => { chat = fn || realChat; };

/** → the object in the answer. Broken JSON is asked for once more, then it is an error. */
async function askJson(system, data) {
  for (let left = 1; ; left -= 1) {
    const text = await chat(system, JSON.stringify(data));
    try { return JSON.parse(/\{[\s\S]*\}/.exec(text)?.[0] ?? ''); } catch { if (!left) throw new Error('Sprachmodell antwortet ohne gültiges JSON'); }
  }
}

module.exports = { askJson, setChat };
