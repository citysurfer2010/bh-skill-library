'use strict';
/** Zottel API. Every chat and card belongs to the signed-in user; foreign ids answer 404. */
const express = require('express');
const mailCard = require('../lib/mail-card');
const mailAttachment = require('../lib/mail-attachment');
const eventCard = require('../lib/event-card');
const gateway = require('../lib/gateway');
const store = require('../lib/store');
const agent = require('../lib/agent');
const routines = require('../lib/routines');
const lessons = require('../lib/lessons');
const queries = require('../lib/queries');
const sideInfo = require('../lib/side');
const uploads = require('../lib/uploads');
const panelRoutes = require('./panel');
const wordAnswer = require('../lib/word-answer');
const watch = require('../lib/watch');
const { subscribe, snapshot, lastSeq } = require('../lib/events');

const MAX_TEXT = 20_000;
const PING_MS = 15_000;

// User apps live on subdomains of the same site, so a cookie alone does not prove where a request came from.
function sameOrigin(req, res, next) {
  if (req.method === 'GET') return next();
  const origin = req.get('origin');
  if (!origin) return process.env.NODE_ENV === 'production' ? res.status(403).json({ error: 'Herkunft fehlt' }) : next();
  try { if (new URL(origin).host === req.get('host')) return next(); } catch { /* falls through */ }
  return res.status(403).json({ error: 'Falsche Herkunft' });
}

const FILE_MAX = 10 * 1024 * 1024;
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic', txt: 'text/plain', csv: 'text/csv', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', zip: 'application/zip', ics: 'text/calendar' };
const mimeOf = (name) => MIME[String(name).split('.').pop().toLowerCase()] || 'application/octet-stream';

function buildRouter() {
  const r = express.Router();
  r.use(sameOrigin);
  r.use((req, _res, next) => { if (req.user.role === 'admin') watch.seenAdmin(req.user.email); next(); });
  const owned = (req, res, next) => {
    req.chat = store.chatOf(req.user.email, req.params.id);
    return req.chat ? next() : res.status(404).json({ error: 'Gespräch nicht gefunden' });
  };

  r.get('/chats', (req, res) => res.json({ chats: store.listChats(req.user.email) }));
  r.post('/chats', (req, res) => res.status(201).json(store.createChat(req.user.email)));
  r.get('/chats/:id', owned, (req, res) => (store.setUnread(req.chat.id, false), res.json({
    chat: { id: req.chat.id, title: req.chat.title, mode: req.chat.mode }, messages: store.visibleMessages(req.chat.id), cards: store.cardsOf(req.chat.id), steps: store.stepsOf(req.chat.id), busy: agent.isRunning(req.chat.id) || store.cardsOf(req.chat.id).some((c) => c.status === 'running'), run: snapshot(req.chat.id), seq: lastSeq(),
  })));
  r.patch('/chats/:id', owned, (req, res) => {
    const { title, mode, pinned } = req.body || {};
    if (typeof pinned === 'boolean') store.setPinned(req.chat.id, pinned);
    if (mode !== undefined) { if (!['do', 'look'].includes(mode)) return res.status(400).json({ error: 'Unbekannter Modus' }); store.setMode(req.chat.id, mode); }
    if (typeof title === 'string' && title.trim()) store.setTitle(req.chat.id, title.trim().slice(0, 80));
    return res.status(204).end();
  });
  r.delete('/chats/:id', owned, (req, res) => { store.deleteChat(req.chat.id); res.status(204).end(); });

  r.post('/chats/:id/messages', owned, async (req, res) => {
    const text = String(req.body?.text || '').trim();
    const files = Array.isArray(req.body?.files) ? store.openUploads(req.chat.id, req.body.files.slice(0, uploads.MAX_FILES)) : [];
    if ((!text && !files.length) || text.length > MAX_TEXT) return res.status(400).json({ error: 'Bitte einen Text angeben' });
    if (agent.isRunning(req.chat.id)) return res.status(409).json({ error: 'Zottel arbeitet noch' });
    if (store.cardsOf(req.chat.id).some((c) => c.status === 'running')) return res.status(409).json({ error: 'Zottel führt gerade etwas aus' });
    // An open card is answered in words: yes, no, or what should be different.
    if (store.pendingCount(req.chat.id)) {
      if (files.length) return res.status(409).json({ error: 'Bitte zuerst die offene Karte beantworten' });
      const out = await wordAnswer.answer(req.chat, req.user.email, text, req.body?.cards, agent);
      if (out.error) return res.status(out.status).json({ error: out.error });
      if (out.answer !== 'change') return res.status(202).json({ answer: out.answer });
    }
    agent.sendMessage(req.chat, req.user.email, text, files).catch((e) => console.error(`[zottel] ${e.message}`));
    return res.status(202).json({ answer: 'message' });
  });
  // Raw bytes instead of a form: only same-origin scripts can send this type.
  r.post('/chats/:id/files', owned, express.raw({ type: 'application/octet-stream', limit: uploads.MAX_BYTES }), (req, res) => {
    uploads.add(req.chat, req.user.email, req.query.name, req.body).then((f) => res.status(201).json(f), (e) => res.status(422).json({ error: e.message }));
  });
  r.post('/chats/:id/stop', owned, (req, res) => { agent.stop(req.chat.id); res.status(204).end(); });

  r.get('/chats/:id/events', owned, (req, res) => {
    // The web entry would otherwise hold the stream back until it is finished.
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    const send = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    const off = subscribe(req.chat.id, send);
    const ping = setInterval(() => res.write(': ping\n\n'), PING_MS);
    req.on('close', () => { clearInterval(ping); off(); });
  });

  const card = (req, res, next) => {
    req.card = store.cardById(req.params.id);
    if (!req.card || !store.chatOf(req.user.email, req.card.chat_id)) return res.status(404).json({ error: 'Karte nicht gefunden' });
    return next();
  };
  // The mail a reply quotes, or the stored draft that would be sent.
  r.get('/cards/:id/mail', card, async (req, res) => {
    const { replyToMessageId, draftId } = req.card.args;
    try {
      if (replyToMessageId && req.card.mail) return res.json(JSON.parse(await gateway.callTool(req.user.email, 'google_gmail_getQuote', { messageId: replyToMessageId })));
      if (!draftId || !/_sendDraft$/.test(req.card.tool)) return res.status(404).json({ error: 'Keine E-Mail' });
      const d = JSON.parse(await gateway.callTool(req.user.email, 'google_gmail_getDraft', { draftId }));
      const old = d.attachments.map((a) => ({ key: `d${a.index}`, name: a.filename, source: '' }));
      const c = req.card.args.compose;
      if (!c) return res.json({ ...d, body: undefined, html: mailCard.view({ tool: 'google_gmail_send', args: d }).html, files: old });
      // Changes made on the card win until it is sent.
      return res.json({ to: c.to || '', cc: c.cc || '', bcc: c.bcc || '', subject: c.subject || '', html: c.body, files: [...old.filter((a) => c.keep.includes(Number(a.key.slice(1)))), ...c.attachments.map((a) => ({ key: a.key, name: a.filename, source: 'neu', open: true }))] });
    } catch (e) { console.error(`[zottel] mail preview: ${e.message}`); return res.status(502).json({ error: 'Die E-Mail ließ sich nicht laden' }); }
  });
  const takesFiles = (c) => c.status === 'pending' && (c.mail || mailCard.isDraft(c.tool));
  // A file for a mail card. Stored only until the card is answered; nothing is sent here.
  r.post('/cards/:id/files', card, express.raw({ type: 'application/octet-stream', limit: FILE_MAX }), (req, res) => {
    if (!takesFiles(req.card)) return res.status(409).json({ error: 'Diese Karte ist schon beantwortet' });
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Die Datei ist leer' });
    if (store.cardFiles(req.card.id).reduce((n, f) => n + f.size, req.body.length) > FILE_MAX) return res.status(413).json({ error: 'Zusammen höchstens 10 MB an neuen Anhängen' });
    const name = uploads.cleanName(req.query.name);
    return res.status(201).json(store.addCardFile(req.card.id, name, mimeOf(name), req.body));
  });
  // Preview and PDF of an open photo card; gone once the card is answered.
  r.get('/cards/:id/files/:fileId', card, (req, res) => {
    const f = store.cardFiles(req.card.id).find((x) => x.id === req.params.fileId);
    const data = f && store.cardFileData(req.card.id, f.id);
    if (!data) return res.status(404).json({ error: 'Nicht mehr vorhanden' });
    res.set({ 'content-type': f.mime, 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-disposition': `inline; filename*=UTF-8''${encodeURIComponent(f.name)}` });
    return res.end(data);
  });
  r.get('/cards/:id/attachments/:key', card, async (req, res) => mailAttachment.send(res, await mailAttachment.open(req.card, req.user.email, req.params.key)));
  // Changes in the composer are kept, so a reload loses nothing. Nothing is sent here.
  r.patch('/cards/:id', card, (req, res) => {
    if (!(req.card.mail || req.card.event || takesFiles(req.card)) || req.card.status !== 'pending') return res.status(409).json({ error: 'Diese Karte ist schon beantwortet' });
    const edits = req.body?.args;
    if (!edits || typeof edits !== 'object' || Object.values(edits).some((v) => typeof v !== 'string' || v.length > 60_000)) return res.status(400).json({ error: 'Ungültige Angaben' });
    if (req.card.event) { const wrong = eventCard.problem(req.card.tool, req.card.args, edits); if (wrong) return res.status(400).json({ error: wrong }); }
    if (!req.card.event) { const wrong = mailCard.problem(edits); if (wrong) return res.status(400).json({ error: wrong }); }
    const files = store.cardFiles(req.card.id);
    const next = req.card.event ? eventCard.compose(req.card.tool, req.card.args, edits) : req.card.mail ? mailCard.compose(req.card.args, edits, files) : { ...req.card.args, compose: mailCard.composeDraft(edits, files) };
    store.setCardArgs(req.card.id, next);
    return res.status(204).end();
  });
  r.post('/cards/:id', card, (req, res) => {
    const { card } = req;
    if (card.status !== 'pending') return res.status(409).json({ error: 'Diese Karte ist schon beantwortet' });
    const { decision, args } = req.body || {};
    if (!['once', 'always', 'reject'].includes(decision)) return res.status(400).json({ error: 'Unbekannte Antwort' });
    const wrong = (card.mail || (mailCard.isDraft(card.tool) && args)) && decision !== 'reject' ? mailCard.problem({ to: card.args.to || card.args.compose?.to || '', cc: card.args.cc || '', bcc: card.args.bcc || '', ...args }) : null;
    const wrongEvent = card.event && decision !== 'reject' ? eventCard.problem(card.tool, card.args, args) : null;
    if (wrong || wrongEvent) return res.status(400).json({ error: wrong || wrongEvent });
    agent.decide(card, req.user.email, decision, args).catch((e) => console.error(`[zottel] ${e.message}`));
    return res.status(202).end();
  });

  r.get('/setup', (req, res) => { const p = store.profileOf(req.user.email); res.json({ done: !!p, chatId: p?.setup_chat_id || null }); });
  r.post('/setup', (req, res) => {
    const p = store.profileOf(req.user.email);
    if (p && !req.body?.restart && store.chatOf(req.user.email, p.setup_chat_id)) return res.json({ chatId: p.setup_chat_id });
    return res.status(201).json({ chatId: agent.startSetup(req.user.email).id });
  });

  r.use(panelRoutes.build(owned));
  r.get('/routines', (req, res) => res.json({ routines: routines.list(req.user.email) }));
  r.patch('/routines/:id', (req, res) => (routines.setActive(req.user.email, req.params.id, !!req.body?.active) ? res.status(204).end() : res.status(404).json({ error: 'Nicht gefunden' })));
  r.delete('/routines/:id', (req, res) => (routines.remove(req.user.email, req.params.id) ? res.status(204).end() : res.status(404).json({ error: 'Nicht gefunden' })));
  r.post('/routines/:id/run', (req, res) => {
    const routine = routines.get(req.user.email, req.params.id);
    if (!routine) return res.status(404).json({ error: 'Nicht gefunden' });
    require('../lib/db').getDb().prepare('UPDATE routines SET next_run = ? WHERE id = ?').run(new Date(0).toISOString(), routine.id);
    agent.runRoutines().catch((e) => console.error(`[zottel] ${e.message}`));
    return res.status(202).end();
  });
  r.get('/lessons', (req, res) => res.json({ lessons: lessons.list(req.user.email) }));
  r.patch('/lessons/:id', (req, res) => (lessons.setStatus(req.user.email, req.params.id, req.body?.status) ? res.status(204).end() : res.status(400).json({ error: 'Es wirken schon 5 Regeln. Pausiere zuerst eine.' })));
  r.delete('/lessons/:id', (req, res) => (lessons.remove(req.user.email, req.params.id) ? res.status(204).end() : res.status(404).json({ error: 'Nicht gefunden' })));

  // The right column; ?chat= only for an own chat, else just activity and routines.
  r.get('/side', (req, res) => res.json(sideInfo.side(req.user.email, req.query.chat ? store.chatOf(req.user.email, String(req.query.chat)) : null, agent.isRunning)));
  r.get('/queries', (req, res) => res.json({ queries: queries.list(req.user.email) }));
  r.post('/queries/:id/use', (req, res) => { const q = queries.use(req.user.email, req.params.id); return q ? res.json(q) : res.status(404).json({ error: 'Nicht gefunden' }); });
  r.delete('/queries/:id', (req, res) => (queries.remove(req.user.email, req.params.id) ? res.status(204).end() : res.status(404).json({ error: 'Nicht gefunden' })));
  r.get('/memories', (req, res) => res.json({ memories: store.memoriesOf(req.user.email) }));
  r.delete('/memories/:id', (req, res) => (store.forgetMemory(req.user.email, Number(req.params.id)) ? res.status(204).end() : res.status(404).json({ error: 'Nicht gefunden' })));
  return r;
}

module.exports = { sameOrigin, buildRouter };
