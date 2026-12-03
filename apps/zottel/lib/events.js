'use strict';
/** Live updates per chat for the open browser windows, plus the current run for windows that join later. */
const listeners = new Map();
const runs = new Map();
let seq = 0;

function subscribe(chatId, send) {
  if (!listeners.has(chatId)) listeners.set(chatId, new Set());
  listeners.get(chatId).add(send);
  return () => { const set = listeners.get(chatId); set?.delete(send); if (set && !set.size) listeners.delete(chatId); };
}

function track(chatId, e) {
  if (e.type === 'state') {
    if (e.state === 'thinking') { if (!runs.has(chatId)) runs.set(chatId, { since: Date.now(), text: '', tools: [] }); } else runs.delete(chatId);
    return;
  }
  const run = runs.get(chatId);
  if (!run) return;
  if (e.type === 'text') run.text += e.text;
  else if (e.type === 'message_end') run.text = '';
  else if (e.type === 'tool') run.tools = [...run.tools, { name: e.name, state: e.state, action: !!e.action }].slice(-60);
}

function publish(chatId, data) { seq += 1; const event = { ...data, seq }; track(chatId, event); for (const send of listeners.get(chatId) || []) send(event); }

/** What a window needs to show a run that is already under way. */
function snapshot(chatId) {
  const run = runs.get(chatId);
  return run ? { elapsed: Date.now() - run.since, text: run.text, tools: run.tools } : null;
}

/** Events up to this number are already contained in what is stored or in the snapshot. */
const lastSeq = () => seq;

module.exports = { subscribe, publish, snapshot, lastSeq };
