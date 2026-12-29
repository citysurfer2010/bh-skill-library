'use strict';
/**
 * /api/external/documents: another app of the platform hands over a file for a user (POST, Zottel: Gmail attachments and whole mails) and asks what
 * became of a mail (GET /mail/<messageId>, lib/mail-status.js), or looks one up to link it (GET /?q=, GET /recent, GET /buildings, GET /<number>; admins, only what
 * they may see), or files a finished outgoing PDF (POST /filed, BH Versand, lib/filed-intake.js).
 * Auth: the act-as
 * secret (lib/app-caller.js), nothing else; the Bearer keys of routes/external.js do not open this route. The work is in lib/mail-intake.js.
 */
const express = require('express');
const { callerOf } = require('../lib/app-caller');
const mailIntake = require('../lib/mail-intake');
const mailStatus = require('../lib/mail-status');
const filedIntake = require('../lib/filed-intake');
const documents = require('../lib/documents');
const transfer = require('../lib/drive-transfer');
const imagePdf = require('../lib/image-pdf');

const FILE_MAX = 25 * 1024 * 1024;

function buildRouter() {
  const r = express.Router();
  r.use((req, res, next) => { // the check comes before the large body is read
    try { req.appUser = callerOf(req); } catch (e) { return res.status(e.status || 401).json({ error: e.message }); }
    return next();
  });
  r.get('/mail/:messageId', (req, res) => res.json(mailStatus.ofMail(req.appUser.email, req.params.messageId)));
  const admin = (req, res, next) => (req.appUser.role === 'admin' ? next() : res.status(403).json({ error: 'Nur für Admins' }));
  r.get('/', admin, (req, res) => {
    // main, type, link ("unit:<key>") narrow the search (BH Immobilien: the notice of a flat)
    const of = (k) => String(req.query[k] || '');
    const all = documents.list({ q: of('q'), main: of('main'), type: of('type'), link: of('link') }, req.appUser).items;
    res.json({ total: all.length, items: all.slice(0, 50).map((d) => ({ number: d.number, title: d.title, sender_name: d.sender_name, doc_date: d.doc_date, doc_type: d.doc_type, channel: d.channel, received_at: d.received_at, own_scan: !!d.mail_own_scan })) });
  });
  // What was filed in the last days, with the text a caller needs to say what it belongs to (BH Vorgänge). Only own documents, no outgoing post.
  r.get('/recent', admin, (req, res) => {
    res.json({ items: documents.recent(req.appUser.email, Math.min(Math.max(Number.parseInt(req.query.days, 10) || 4, 1), 30)) });
  });
  r.get('/buildings', admin, (req, res) => res.json({ items: documents.properties(req.appUser).filter((p) => p.kind === 'building').map((p) => ({ ref: p.ref, label: p.label })) }));
  // One document by its number, for an app that needs the file itself (BH Versand attaches it to a letter).
  r.get('/:number', admin, (req, res) => {
    const d = /^D\d{6}$/.test(req.params.number) ? documents.get(req.params.number, req.appUser) : null;
    if (!d || documents.isPending(d)) return res.status(404).json({ error: 'Dokument nicht gefunden' });
    return res.json({ number: d.number, title: d.title, drive_id: d.drive_id, file_name: d.file_name, mime: d.mime });
  });
  // the bytes of one document as PDF, read only (BH Immobilien: attachments of a statement letter); only what the person may see
  r.get('/:ref/file', admin, async (req, res) => {
    const d = documents.get(req.params.ref, req.appUser);
    if (!d?.drive_id) return res.status(404).json({ error: 'Dokument nicht gefunden' });
    try {
      const raw = await transfer.get(req.appUser.email, d.drive_id);
      const bytes = imagePdf.isPhoto(raw.mimeType) ? await imagePdf.toPdf(raw.bytes, raw.mimeType) : raw.bytes;
      if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') return res.status(415).json({ error: 'Das Dokument ist kein PDF' });
      if (bytes.length > FILE_MAX) return res.status(413).json({ error: 'Das Dokument ist größer als 25 MB' });
      return res.json({ number: d.number, name: d.file_name, size: bytes.length, base64: bytes.toString('base64') });
    } catch (e) { return res.status(502).json({ error: `Die Datei ließ sich nicht laden: ${String(e.message).slice(0, 200)}` }); }
  });
  r.use(express.json({ limit: '30mb' }));
  // A finished PDF with finished details (outgoing post, lib/filed-intake.js).
  r.post('/filed', admin, async (req, res) => {
    try { const out = await filedIntake.ingest(req.appUser, req.body || {}); res.status(out.duplicate ? 200 : 201).json(out); }
    catch (e) { res.status(e.status || 502).json({ error: e.message.slice(0, 300) }); }
  });
  r.post('/', async (req, res) => {
    try { const out = await mailIntake.ingest(req.appUser, req.body || {}); res.status(out.duplicate ? 200 : 201).json(out); }
    catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Das hat nicht geklappt' }); }
  });
  r.use((err, _req, res, _next) => res.status(err.status || 400).json({ error: err.type === 'entity.too.large' ? 'Die Anfrage ist zu groß' : 'Ungültige Anfrage' }));
  return r;
}

module.exports = { buildRouter };
