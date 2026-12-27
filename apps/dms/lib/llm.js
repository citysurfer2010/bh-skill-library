'use strict';
/**
 * AI calls go exclusively through the central gateway (OpenAI-compatible). Never directly to the provider:
 * The gateway manages costs, models and access. Models are tiers: tier:fast, tier:balanced, tier:quality.
 */
const fs = require('fs');
const aiPause = require('./ai-pause');

const GATEWAY_URL = 'http://llm-gateway:18790/v1';
const TOKEN_FILE = '/etc/devbox/llm/token';
const TIMEOUT_MS = 120_000;
// no credit, rate limit, gateway or provider overloaded: not the file's fault, the DMS pauses (ai-pause.js)
const UNAVAILABLE = [402, 429, 503];
const NO_CREDIT = /insufficient[_ ](quota|credit|balance|funds)|credit balance|exceeded your current quota/i;

async function failure(res) {
  const error = new Error(`LLM-Gateway antwortet ${res.status}`);
  const body = await Promise.resolve(res.text?.()).catch(() => '');
  // 502: the gateway itself keeps the provider locked for some minutes after its limit
  if (!UNAVAILABLE.includes(res.status) && !(res.status === 502 && /provider_limit|cooldown|no provider/i.test(body || ''))) return error;
  aiPause.mark(res.status === 402 || NO_CREDIT.test(body || ''));
  return Object.assign(error, { aiUnavailable: true });
}

function readToken(tokenFile) {
  try {
    return fs.readFileSync(tokenFile, 'utf8').trim();
  } catch (e) {
    throw new Error(`LLM-Token nicht lesbar (${tokenFile}): ${e.code || e.message}`);
  }
}

/** Returns the response text. tokenFile and fetchImpl can be overridden only for tests, the gateway address cannot. */
async function chat({ messages, model = 'tier:balanced', ...options }, { tokenFile = TOKEN_FILE, fetchImpl = fetch } = {}) {
  if (!Array.isArray(messages) || !messages.length) throw new Error('messages required');
  const res = await fetchImpl(`${GATEWAY_URL}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${readToken(tokenFile)}` },
    body: JSON.stringify({ ...options, model, messages }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw await failure(res);
  const data = await res.json();
  aiPause.ok();
  return data.choices?.[0]?.message?.content ?? '';
}

module.exports = { chat, GATEWAY_URL, TOKEN_FILE };
