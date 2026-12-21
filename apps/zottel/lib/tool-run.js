'use strict';
/** Runs the tool calls of one round. Reading runs in parallel, everything else one after the other. */
const store = require('./store');
const gateway = require('./gateway');
const { isSafe, isOwnWork } = require('./tool-policy');
const { runLocal } = require('./local-tools');
const { publish } = require('./events');
const draftCheck = require('./draft-check');
const mailCard = require('./mail-card');
const photoTool = require('./photo-tool');
const letterPost = require('./letter-post');
const browserForm = require('./browser-form');
const attachmentFile = require('./attachment-file');
const driveNames = require('./drive-names');
const { chatProblem } = require('./mail-labels');
const { LOCAL_TOOLS } = require('./agent-tools');

const RESULT_LIMIT = 16 * 1024;
const BATCH_LIMIT = 32 * 1024;
const MAX_BATCH = 6;
// Zottel's own reading tools may also sit in a batch.
const LOCAL_READ = new Set(['find_tools', 'property_folder']);
const LOOK_ONLY = 'Du bist im Modus „Nur schauen“. Änderungen sind dort nicht möglich. Sag dem User, dass er auf „Machen“ wechseln kann.';

const clip = (text, limit = RESULT_LIMIT) => (text.length > limit ? `${text.slice(0, limit)}\n[gekürzt]` : text);
const fromText = (v) => { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } };
/** Models sometimes send nested values as text, or the name of a tool instead of use_tool. */
function parseArgs(call) {
  const args = fromText(call.function.arguments || '{}');
  if (!args || typeof args !== 'object') return null;
  return call.function.name === 'use_tool' ? { ...args, calls: fromText(args.calls), arguments: fromText(args.arguments) } : args;
}
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * A page is opened only if its address came from a search or from the person.
 * Otherwise text in a mail could send private data out, hidden in an address.
 */
function knownPage(chat, name, args) {
  const urls = name === 'web_fetch' ? [String(args?.url || '')] : browserForm.urlsOf(name, args);
  if (!urls.length) return name !== 'web_fetch';
  const heard = store.activeMessages(chat.id).filter((m) => m.role === 'user' || (m.role === 'tool' && m.tool_name === 'web_search')).flatMap((m) => m.content.split(/[\s<>"')\]]+/));
  return urls.every((url) => /^https?:\/\//.test(url) && heard.some((w) => w === url || w.replace(/[.,;:!?]+$/, '') === url));
}

// Text others wrote: after reading it in this task, a trusted action still shows its card (as in Buddy, 06.12.2026).
const FOREIGN = /^(google_gmail|google_drive|google_docs|google_sheets|web|browser|icloud_mail|nas|files)_/;
function readForeign(chat) {
  const list = store.activeMessages(chat.id); const since = list.findLastIndex((m) => m.role === 'user');
  return list.slice(since + 1).some((m) => m.role === 'tool' && (FOREIGN.test(m.tool_name || '') || /^## (google_gmail|google_drive|google_docs|google_sheets|web|browser|icloud_mail|nas|files)_/m.test(m.content)));
}
// A slow source does not hold up the answer; the call still runs to its end.
const readWait = () => Number(process.env.ZOTTEL_READ_WAIT_MS || 25_000);

const UNKNOWN_PAGE = 'Fehler: Diese Adresse kommt weder aus einer Suche noch vom User. Suche zuerst mit web_search und öffne eine Adresse aus den Treffern.';

/** A call without a real tool must never become a card. An unreachable catalog does not block known names. */
async function problemWith(email, name, args) {
  if (!name) return 'Fehler: Der Name des Werkzeugs fehlt. Rufe use_tool mit name und arguments auf.';
  if (args !== undefined && args !== null && !isObject(args)) return 'Fehler: arguments muss ein Objekt sein.';
  const catalog = await gateway.listTools(email).catch(() => []);
  const tool = catalog.find((t) => t.name === name);
  if (catalog.length && !tool) return `Fehler: Das Werkzeug „${name}“ gibt es nicht. Suche mit find_tools.`;
  const missing = (tool?.inputSchema?.required || []).filter((k) => args?.[k] === undefined || args[k] === '');
  return missing.length ? `Fehler: Es fehlen Angaben: ${missing.join(', ')}.` : null;
}

async function runPlatformTool(chat, email, name, args, action = false) {
  publish(chat.id, { type: 'tool', state: 'start', name, action });
  try {
    const call = gateway.callTool(email, name, args);
    let timer; const late = action ? null : new Promise((resolve) => { timer = setTimeout(resolve, readWait(), null); });
    const raw = await (late ? Promise.race([call, late]) : call); clearTimeout(timer);
    if (raw === null) { call.catch(() => {}); publish(chat.id, { type: 'tool', state: 'failed', name, action }); return `Fehler: ${name} hat nach ${Math.round(readWait() / 1000)} Sekunden noch nicht geantwortet. Antworte mit dem, was du hast, und sag, dass diese Quelle fehlt.`; }
    publish(chat.id, { type: 'tool', state: 'done', name, action });
    return clip(raw);
  } catch (e) {
    publish(chat.id, { type: 'tool', state: 'failed', name, action });
    return `Fehler: ${e.message}`;
  }
}

/** Several independent lookups in one call. Nothing that changes data gets in here: changes need their own card. */
async function runBatch(chat, email, calls) {
  const entries = calls.slice(0, MAX_BATCH);
  const limit = Math.min(RESULT_LIMIT, Math.floor(BATCH_LIMIT / entries.length));
  const results = await Promise.all(entries.map(async (c) => {
    const name = String(c?.name || '');
    // 15.12.2026: the model put find_tools into calls four times in a row and lost a round each time.
    if (LOCAL_READ.has(name)) return `## ${name}\n${clip(await runLocal(chat, email, name, isObject(c.arguments) ? c.arguments : {}), limit)}`;
    if (OWN.has(name)) return `## ${name}\nFehler: Nicht ausgeführt. ${name} ist ein eigenes Werkzeug: direkt als ${name} aufrufen, nicht über use_tool.`;
    if (browserForm.isInternal(name)) return `## ${name}\nFehler: Nicht ausgeführt. ${name} ist intern und geht auch im Sammelaufruf nicht.`;
    if (!isSafe(name, c.arguments) || !knownPage(chat, name, c.arguments)) return isSafe(name, c.arguments) ? `## ${name}\n${UNKNOWN_PAGE}` : `## ${name}\nFehler: Nicht ausgeführt. Im Sammelaufruf geht nur Lesen, rufe dieses Werkzeug einzeln auf.`;
    return `## ${name}\n${clip(await runPlatformTool(chat, email, name, browserForm.prepare(name, c.arguments || {})), limit)}`;
  }));
  if (calls.length > MAX_BATCH) results.push(`Nicht ausgeführt: ${calls.length - MAX_BATCH} weitere Aufrufe, höchstens ${MAX_BATCH} je Sammelaufruf.`);
  return results.join('\n\n');
}

// 15.12.2026: the model sent file_attachment through use_tool and inside calls; such calls run as the direct call.
const OWN = new Set(LOCAL_TOOLS.map((f) => f.function.name).filter((n) => n !== 'use_tool'));
function direct(call) {
  if (call.function.name !== 'use_tool') return call;
  const args = parseArgs(call); if (!args) return call;
  const one = Array.isArray(args.calls) && args.calls.length === 1 ? args.calls[0] : (!args.calls?.length ? { name: args.name, arguments: args.arguments } : null);
  if (!one || !OWN.has(String(one.name || ''))) return call;
  return { ...call, function: { name: String(one.name), arguments: JSON.stringify(isObject(one.arguments) ? one.arguments : {}) } };
}

/**
 * Several mails in one batch become one call each, so each gets its own card (18.12.2026: the second mail was lost).
 * Done before the message is stored, because every call needs its own result. Reads stay together in the batch.
 */
function splitMails(calls) {
  return calls.flatMap((call) => {
    const args = call.function.name === 'use_tool' ? parseArgs(call) : null;
    if (!Array.isArray(args?.calls)) return [call];
    const ready = (c) => mailCard.isComposer(String(c?.name || '')) && isObject(c.arguments) && c.arguments.to && c.arguments.body;
    const mails = args.calls.filter(ready); const rest = args.calls.filter((c) => !ready(c));
    if (!mails.length) return [call];
    const make = (id, a) => ({ ...call, id, function: { name: 'use_tool', arguments: JSON.stringify(a) } });
    return [...(rest.length ? [make(call.id, { calls: rest })] : []), ...mails.slice(0, MAX_BATCH).map((m, i) => make(`${call.id}_m${i + 1}`, { name: m.name, arguments: m.arguments }))];
  });
}

/** → { content, name }, or null when a card waits for the user. */
async function runCall(chat, email, call) {
  const fn = call.function.name;
  const args = parseArgs(call);
  if (!args) return { content: 'Fehler: Die Parameter waren kein gültiges JSON.', name: fn };
  if (fn === 'photos_pdf') { const r = await photoTool.propose(chat, email, call, args, chat.mode === 'look' ? LOOK_ONLY : null); return r && { ...r, name: fn }; }
  if (fn === 'post_letter') { const r = await letterPost.propose(chat, email, call, args, chat.mode === 'look' ? LOOK_ONLY : null); return r && { ...r, name: fn }; }
  if (fn === 'submit_form') { const r = await browserForm.propose(chat, email, call, args, chat.mode === 'look' ? LOOK_ONLY : null); return r && { ...r, name: fn }; }
  if (fn === 'form_upload') { const r = await browserForm.upload(chat, email, args, chat.mode === 'look' ? LOOK_ONLY : null); return { ...r, name: fn }; }
  if (fn === 'file_attachment') { const r = await attachmentFile.propose(chat, email, call, args, chat.mode === 'look' ? LOOK_ONLY : null); return r && { ...r, name: fn }; }
  if (fn !== 'use_tool') return { content: await runLocal(chat, email, fn, args), name: fn };
  if (args.calls !== undefined && !Array.isArray(args.calls)) return { content: 'Fehler: calls muss eine Liste sein, z. B. [{"name": …, "arguments": {…}}]. Änderungen nie in calls, sondern einzeln mit name und arguments.', name: fn };
  if (Array.isArray(args.calls) && args.calls.length) return { content: await runBatch(chat, email, args.calls), name: String(args.calls[0]?.name || fn) };
  const name = mailCard.preferSend(String(args.name || ''), store.activeMessages(chat.id).findLast((m) => m.role === 'user')?.content);
  let toolArgs = args.arguments || {};
  if (attachmentFile.isInternal(name)) return { content: 'Fehler: Mail-Anhänge in Drive ablegen geht mit file_attachment.', name };
  if (letterPost.isInternal(name)) return { content: 'Fehler: Briefe per Post gehen nur mit post_letter (driveFileId des Briefs).', name };
  if (browserForm.isInternal(name)) return { content: 'Fehler: Absenden geht nur mit submit_form (mit Karte), Dateien mit form_upload; Bildschirmfotos macht Zottel selbst.', name };
  const problem = chatProblem(name, toolArgs) || await problemWith(email, name, args.arguments);
  if (problem) return { content: problem, name: name || fn };
  if (!knownPage(chat, name, toolArgs)) return { content: UNKNOWN_PAGE, name };
  if (browserForm.isFree(name)) {
    if (chat.mode === 'look' && browserForm.lookBlocked(name)) return { content: LOOK_ONLY, name };
    const refused = browserForm.check(name, toolArgs);
    return { content: refused || await runPlatformTool(chat, email, name, browserForm.prepare(name, toolArgs), true), name };
  }
  const safe = isSafe(name, toolArgs);
  if (!safe && chat.mode === 'look') return { content: LOOK_ONLY, name };
  if (safe) return { content: await runPlatformTool(chat, email, name, toolArgs), name };
  if (isOwnWork(name, toolArgs)) return { content: await runPlatformTool(chat, email, name, toolArgs, true), name };
  if (mailCard.lacksReply(name, toolArgs) && !store.activeMessages(chat.id).some((m) => m.content === mailCard.REPLY_MISSING)) return { content: mailCard.REPLY_MISSING, name };
  toolArgs = await driveNames.apply(email, name, toolArgs);
  const quotes = draftCheck.isMail(name, toolArgs) ? await draftCheck.unsupported(chat, toolArgs) : [];
  if (quotes.length && !draftCheck.alreadyRetried(chat)) return { content: draftCheck.retryText(quotes), name };
  // Trusted actions run without a card, unless the text needs a look or others' text was read in this task.
  if (store.isTrusted(email, name) && !mailCard.isMail(name) && !quotes.length && !readForeign(chat)) return { content: await runPlatformTool(chat, email, name, toolArgs, true), name };
  publish(chat.id, { type: 'card', card: store.addCard(chat.id, { tool: name, args: toolArgs, toolCallId: call.id, hint: quotes.length ? `Nicht belegt, bitte prüfen: ${quotes.map((q) => `„${q}“`).join('; ')}` : null }) });
  return null;
}

const isReading = (call) => {
  const args = parseArgs(call);
  if (LOCAL_READ.has(call.function.name)) return true;
  return call.function.name === 'use_tool' && !!args && (args.calls?.length ? true : isSafe(String(args.name || ''), args.arguments));
};

const STOPPED = Symbol('stopped');
/** Stopping does not wait for a slow lookup. Changes are always waited for, otherwise nobody knows whether they happened. */
function orStopped(work, signal) {
  if (!signal) return work;
  if (signal.aborted) return STOPPED;
  return new Promise((resolve) => { signal.addEventListener('abort', () => resolve(STOPPED), { once: true }); work.then(resolve); });
}

/** Every call gets a result, also when it breaks: a missing result would block the whole conversation. */
async function runCalls(chat, email, given, signal) {
  const calls = given.map(direct);
  const guarded = (call) => runCall(chat, email, call).catch((e) => ({ content: `Fehler: ${e.message}`, name: call.function.name }));
  const early = new Map(calls.filter(isReading).map((c) => [c, guarded(c)]));
  for (const call of calls) {
    const work = early.get(call) || (signal?.aborted ? null : guarded(call));
    const r = await (isReading(call) ? orStopped(work, signal) : work) || null;
    if (r === STOPPED || (!work && signal?.aborted)) { store.addMessage(chat.id, { role: 'tool', content: 'Angehalten, nicht ausgeführt.', toolCallId: call.id, toolName: call.function.name }); continue; }
    if (r) store.addMessage(chat.id, { role: 'tool', content: r.content, toolCallId: call.id, toolName: r.name });
  }
}

module.exports = { splitMails, runCalls, clip, MAX_BATCH, readForeign };
