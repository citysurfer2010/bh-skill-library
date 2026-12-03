'use strict';
/** After a restart: a conversation that was cut off gets a message instead of silence (03.12.2026). */
const store = require('./store');
const { CONTINUE } = require('./final-answer');

const WINDOW_MS = 24 * 3600_000;
const UNCLEAR = 'Unterbrochen. Es ist unklar, ob das ausgeführt wurde. Vor einer Wiederholung nachsehen.';

function recoverInterrupted(at = Date.now()) {
  let count = 0;
  for (const { id } of store.recentChats(new Date(at - WINDOW_MS).toISOString())) {
    for (const card of store.cardsOf(id).filter((c) => c.status === 'running')) store.finishCard(card.id, 'failed', UNCLEAR);
    if (store.pendingCount(id)) continue;
    const messages = store.activeMessages(id);
    const last = messages.at(-1);
    if (!last || (last.role === 'assistant' && !last.tool_calls)) continue;
    const answered = new Set(messages.filter((m) => m.role === 'tool').map((m) => m.tool_call_id));
    const open = messages.flatMap((m) => m.tool_calls || []).filter((c) => !answered.has(c.id));
    for (const c of open) store.addMessage(id, { role: 'tool', content: UNCLEAR, toolCallId: c.id, toolName: c.function.name });
    store.addMessage(id, { role: 'assistant', content: `Ich wurde unterbrochen, bevor ich antworten konnte.\n\n${CONTINUE}` });
    store.setUnread(id, true);
    count += 1;
  }
  return count;
}

module.exports = { recoverInterrupted };
