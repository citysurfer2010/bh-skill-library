'use strict';
/**
 * 15.12.2026: DeepSeek sometimes writes a tool call as text ("<｜DSML｜ calls> … invoke …") instead of a real call,
 * also in the last round where tools are forbidden. That text must never reach the person. In a normal round the
 * call is recovered, in the last round it is dropped and the run ends with a real answer.
 */
const START = /<\s*[|｜]\s*DSML\s*[|｜]|<\s*\/?\s*(tool_calls?|function_calls?|invoke)\b|<\s*[|｜]\s*tool[▁_ ]call|<\s*[|｜]\s*(calls?|invoke)\b/i;
const HOLD = 40;

const has = (text) => START.test(String(text || ''));
/** The text in front of the markup; only that may be shown. */
const before = (text) => { const s = String(text || ''); const m = s.match(START); return m ? s.slice(0, m.index).trimEnd() : s; };

const fromText = (v) => { try { return JSON.parse(v); } catch { return v; } };
/** Real tool calls from DSML-like markup: invoke name="…" with parameter name="…" string="true|false">value</…>. */
function calls(text) {
  const out = [];
  const invokes = String(text || '').split(/<\s*[|｜]?\s*(?:DSML\s*[|｜]\s*)?invoke\b/i).slice(1);
  for (const [i, block] of invokes.entries()) {
    const name = block.match(/name\s*=\s*"([^"]+)"/)?.[1];
    if (!name) continue;
    const args = {};
    const params = /parameter\s+name\s*=\s*"([^"]+)"(?:\s+string\s*=\s*"(true|false)")?\s*>([\s\S]*?)<\s*\/?\s*[|｜]?\s*(?:DSML\s*[|｜]\s*)?parameter/gi;
    for (let m = params.exec(block); m; m = params.exec(block)) args[m[1]] = m[2] === 'true' ? m[3] : fromText(m[3].trim());
    out.push({ id: `text_${Date.now().toString(36)}_${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } });
  }
  return out;
}

/**
 * Streams text but holds back anything that might be the start of markup. Once markup is certain, the rest of
 * the round stays hidden. finish() releases what was held back if it was harmless.
 */
function streamGuard(emit) {
  let held = ''; let blocked = false;
  const push = (piece) => {
    if (blocked) return;
    held += piece;
    if (has(held)) { const keep = before(held); if (keep) emit(keep); held = ''; blocked = true; return; }
    const lt = held.lastIndexOf('<');
    if (lt === -1 || held.length - lt > HOLD) { emit(held); held = ''; return; }
    if (lt > 0) { emit(held.slice(0, lt)); held = held.slice(lt); }
  };
  const finish = () => { if (!blocked && held) emit(held); held = ''; };
  return { push, finish, get blocked() { return blocked; } };
}

module.exports = { has, before, calls, streamGuard };
