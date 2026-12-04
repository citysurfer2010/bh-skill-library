'use strict';
/** The conversation loop: stream the answer, run tools, pause for confirmation cards, resume. */
const mailCard = require('./mail-card');
const eventCard = require('./event-card');
const store = require('./store');
const gateway = require('./gateway');
const llm = require('./chat-llm');
const { LOCAL_TOOLS, commonTools } = require('./agent-tools');
const { LAST_STEP, CONTINUE, rescue } = require('./final-answer');
const { runCalls, clip } = require('./tool-run');
const { publish } = require('./events');
const { systemPrompt } = require('./prompt');
const watch = require('./watch');

const MODEL = 'tier:balanced';
const SUMMARY_MODEL = 'tier:fast';
const MAX_ROUNDS = 16;
const COMPACT_AFTER = 40;
const KEEP_RECENT = 14;

const running = new Map();
const isRunning = (chatId) => running.has(chatId);
const stopWishes = new Set();
/** A card action that already started is finished first, then the chat stops. */
function stop(chatId) {
  if (running.has(chatId)) running.get(chatId).abort();
  if (store.cardsOf(chatId).some((c) => c.status === 'running')) stopWishes.add(chatId);
}

const toApi = (m) => (m.role === 'tool'
  ? { role: 'tool', tool_call_id: m.tool_call_id, content: m.content }
  : { role: m.role, content: m.content || null, ...(m.tool_calls ? { tool_calls: m.tool_calls } : {}) });

async function compact(chat) {
  const messages = store.activeMessages(chat.id);
  if (messages.length <= COMPACT_AFTER) return;
  // Cut at a user message: tool results must stay directly behind their call.
  const cut = messages.slice(0, -KEEP_RECENT).reverse().find((m) => m.role === 'user');
  const end = messages.findIndex((m) => m === cut);
  if (end <= 0) return;
  const older = messages.slice(0, end).filter((m) => m.content && m.role !== 'tool').map((m) => `${m.role}: ${m.content}`).join('\n').slice(0, 24_000);
  const prompt = `Fasse dieses Gespräch knapp auf Deutsch zusammen. Erhalte Entscheidungen, Namen, Zahlen und offene Punkte.\n\nBisherige Zusammenfassung:\n${chat.summary}\n\nGespräch:\n${older}`;
  const { content } = await llm.complete({ model: SUMMARY_MODEL, messages: [{ role: 'user', content: prompt }] });
  if (!content) return;
  store.setSummary(chat.id, content);
  store.compactUpTo(chat.id, messages[end - 1].id);
}


async function oneRound(chatId, email, chat, last, signal, seen) {
  const onText = (text) => { seen.text += text; publish(chatId, { type: 'text', text }); };
  const catalog = await gateway.listTools(email).catch(() => []);
  const areas = chat.kind === 'setup' ? [...new Set(catalog.map((t) => t.name.split('_')[0]))] : [];
  const system = systemPrompt(email, chat, areas, commonTools(catalog));
  const history = store.activeMessages(chatId);
  const messages = [{ role: 'system', content: last ? `${system}\n\n${LAST_STEP}` : system }, ...history.map(toApi)];
  let reply = { content: '', toolCalls: [] };
  try { reply = await llm.complete({ model: MODEL, messages, tools: LOCAL_TOOLS, ...(last ? { toolChoice: 'none' } : {}), signal, onText }); } catch (e) {
    if (signal.aborted) throw e;
    console.error(`[zottel] ${e.message}`);
  }
  const toolCalls = last ? [] : reply.toolCalls;
  // Some models ask for tools although they are forbidden. Those calls are dropped, never run.
  const usable = last && reply.toolCalls.length ? '' : reply.content;
  if (toolCalls.length || usable.trim()) return { content: usable, toolCalls };
  // Half a text may already be on the screen, the answer gets its own message.
  if (seen.text) { publish(chatId, { type: 'message_end' }); seen.text = ''; }
  const content = await rescue({ model: MODEL, system, messages: history, cards: store.cardsOf(chatId), signal, onText });
  return { content, toolCalls, rescued: true };
}

async function loop(chatId, email) {
  if (running.has(chatId)) return;
  const controller = new AbortController();
  const seen = { text: '' }; const started = Date.now(); let rounds = 0; let outcome = 'done';
  const before = store.activeMessages(chatId).at(-1)?.id || 0;
  running.set(chatId, controller);
  publish(chatId, { type: 'state', state: 'thinking' });
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      rounds = round + 1;
      const chat = store.chatOf(email, chatId);
      if (!chat) return;
      // Summarising only saves space, a failure there must not cost the answer.
      await compact(chat).catch((e) => console.error(`[zottel] compact: ${e.message}`));
      const fresh = store.chatOf(email, chatId);
      if (round === MAX_ROUNDS - 1) outcome = 'limit';
      const { content, toolCalls, rescued } = await oneRound(chatId, email, fresh, round === MAX_ROUNDS - 1, controller.signal, seen);
      if (rescued) outcome = 'rescue';
      seen.text = '';
      store.addMessage(chatId, { role: 'assistant', content, toolCalls: toolCalls.length ? toolCalls : null });
      publish(chatId, { type: 'message_end' });
      if (!toolCalls.length) break;
      await runCalls(fresh, email, toolCalls, controller.signal);
      if (store.openCount(chatId)) { if (store.pendingCount(chatId)) publish(chatId, { type: 'state', state: 'waiting' }); return; }
      controller.signal.throwIfAborted();
    }
    publish(chatId, { type: 'state', state: 'done' });
  } catch (e) {
    const aborted = controller.signal.aborted;
    outcome = aborted ? 'stopped' : 'error';
    if (!aborted) console.error(`[zottel] ${e.message}`);
    if (store.chatOf(email, chatId)) {
      // What was already on the screen stays.
      if (seen.text.trim()) { store.addMessage(chatId, { role: 'assistant', content: seen.text }); publish(chatId, { type: 'message_end' }); }
      const text = aborted ? `Angehalten. ${CONTINUE}` : `Das hat gerade nicht geklappt. ${CONTINUE}`;
      store.addMessage(chatId, { role: 'assistant', content: text });
      publish(chatId, { type: 'text', text });
      publish(chatId, { type: 'message_end' });
    }
    publish(chatId, { type: 'state', state: 'done' });
  } finally {
    running.delete(chatId);
    try {
      const own = store.activeMessages(chatId).filter((m) => m.id > before && m.role === 'tool');
      watch.record({ chatId, ms: Date.now() - started, rounds, outcome, tools: own.length, failed: own.filter((m) => m.content.startsWith('Fehler:')).length });
    } catch (e) { console.error(`[zottel] watch: ${e.message}`); }
  }
}

function sendMessage(chat, email, text, uploads = []) {
  const id = store.addMessage(chat.id, { role: 'user', content: text });
  store.attachUploads(id, uploads);
  if (chat.title === 'Neues Gespräch') store.setTitle(chat.id, (text || uploads[0]?.name || '').replace(/\s+/g, ' ').slice(0, 50));
  return loop(chat.id, email);
}

/** First start: Zottel introduces himself and sets himself up together with the person. */
function startSetup(email) {
  const chat = store.createSetupChat(email);
  store.addMessage(chat.id, { role: 'user', content: 'Hallo! Das ist mein erster Start mit dir.', hidden: true });
  loop(chat.id, email).catch((e) => console.error(`[zottel] ${e.message}`));
  return chat;
}

/** Only texts that were on the card can be changed, nothing can be added. */
function editable(card, edits) {
  if (mailCard.isComposer(card.tool)) return mailCard.compose(card.args, edits && typeof edits === 'object' ? edits : {});
  // Mail and event cards may have been saved while typing: the model always learns the final version.
  if (eventCard.isEvent(card.tool)) return eventCard.compose(card.tool, card.args, edits && typeof edits === 'object' ? edits : {});
  const out = Object.entries(edits && typeof edits === 'object' ? edits : {}).filter(([k, v]) => Object.hasOwn(card.args, k) && typeof card.args[k] === 'string' && typeof v === 'string' && v !== card.args[k] && v.length <= 20_000);
  return out.length ? Object.fromEntries(out) : null;
}

/** The user's answer to a card. Continues the conversation once no card is open any more. */
async function decide(shown, email, decision, edits) {
  const changed = decision === 'reject' ? null : editable(shown, edits);
  const card = changed ? { ...shown, args: mailCard.isComposer(shown.tool) || eventCard.isEvent(shown.tool) ? changed : { ...shown.args, ...changed } } : shown;
  if (decision === 'reject') {
    store.finishCard(card.id, 'rejected', null);
    store.addMessage(card.chat_id, { role: 'tool', content: 'Der User hat das abgelehnt. Führe es nicht aus und frage nach, was stattdessen passieren soll.', toolCallId: card.tool_call_id, toolName: card.tool });
  } else {
    // A mail is always shown before it goes out: "always" counts as once there.
    if (decision === 'always' && !mailCard.isMail(card.tool)) store.trust(email, card.tool);
    if (changed) store.setCardArgs(card.id, card.args);
    store.finishCard(card.id, 'running', null);
    const chat = store.chatOf(email, card.chat_id);
    let status = 'done'; let result;
    publish(chat.id, { type: 'state', state: 'thinking' });
    publish(chat.id, { type: 'tool', state: 'start', name: card.tool, action: true });
    try { result = clip(await gateway.callTool(email, card.tool, card.args)); publish(chat.id, { type: 'tool', state: 'done', name: card.tool, action: true }); } catch (e) { status = 'failed'; result = `Fehler: ${e.message}`; publish(chat.id, { type: 'tool', state: 'failed', name: card.tool, action: true }); }
    store.finishCard(card.id, status, result.slice(0, 500));
    if (changed && mailCard.isComposer(card.tool)) result = `${result}\n\nSo hat der User die E-Mail bestätigt, das gilt:\n${mailCard.summary(card.args)}`;
    else if (changed && eventCard.isEvent(card.tool)) result = `${result}\n\nSo hat der User den Termin bestätigt, das gilt:\n${eventCard.summary(card.tool, card.args)}`;
    else if (changed) result = `${result}\n\nVom User vor dem Ausführen geändert, das gilt: ${JSON.stringify(changed).slice(0, 4000)}`;
    store.addMessage(card.chat_id, { role: 'tool', content: result, toolCallId: card.tool_call_id, toolName: card.tool });
  }
  publish(card.chat_id, { type: 'card', card: store.cardById(card.id) });
  if (store.openCount(card.chat_id)) {
    if (store.pendingCount(card.chat_id)) publish(card.chat_id, { type: 'state', state: 'waiting' });
    return;
  }
  if (stopWishes.delete(card.chat_id) && !running.has(card.chat_id)) {
    store.addMessage(card.chat_id, { role: 'assistant', content: `Angehalten. Die bestätigte Aktion ist noch gelaufen. ${CONTINUE}` });
    publish(card.chat_id, { type: 'state', state: 'done' });
    return;
  }
  await loop(card.chat_id, email);
}

/** Starts every routine that is due. Changes still wait for a card. */
async function runRoutines(at = new Date()) {
  const routines = require('./routines');
  for (const r of routines.due(at)) {
    if (r.chat_id && running.has(r.chat_id)) continue;
    const chat = (r.chat_id && store.chatOf(r.user_email, r.chat_id)) || store.createRoutineChat(r.user_email, r.title);
    routines.markRun(r.id, chat.id, at);
    store.addMessage(chat.id, { role: 'user', content: `Routine „${r.title}“: ${r.prompt}` });
    store.setUnread(chat.id, true);
    loop(chat.id, r.user_email).catch((e) => console.error(`[zottel] ${e.message}`));
  }
}

module.exports = { MAX_ROUNDS, sendMessage, decide, startSetup, runRoutines, isRunning, stop };
