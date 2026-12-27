'use strict';
/** /api/documents, /api/dms-meta, /api/watch, /api/lookup (21.12.2026). Admins only, same origin for changes (server.js). */
const express = require('express');
const { getDb } = require('../lib/db');
const documents = require('../lib/documents');
const categories = require('../lib/categories');
const links = require('../lib/links');
const intake = require('../lib/intake');
const apps = require('../lib/apps');
const gateway = require('../lib/gateway');
const imports = require('../lib/imports');
const adopt = require('../lib/adopt');
const propertyFolders = require('../lib/property-folders');
const nameApply = require('../lib/name-apply');
const retry = require('../lib/retry');
const content = require('../lib/content');
const aiPause = require('../lib/ai-pause');
const nameRoutes = require('./name-templates');

function sameOrigin(req, res, next) {
  if (req.method === 'GET') return next();
  const origin = req.get('origin');
  if (!origin) return process.env.NODE_ENV === 'production' ? res.status(403).json({ error: 'Herkunft fehlt' }) : next();
  try { if (new URL(origin).host === req.get('host')) return next(); } catch { /* falls through */ }
  return res.status(403).json({ error: 'Falsche Herkunft' });
}
const wrap = (fn) => async (req, res) => {
  try { const out = await fn(req, res); if (!res.headersSent) res.json(out); } catch (e) { res.status(e.status || 500).json({ error: e.message }); }
};
const user = (req) => ({ email: req.user.email, role: req.user.role });
const folderIdOf = (v) => { const s = String(v || '').trim(); const m = /\/folders\/([\w-]{10,})/.exec(s) || /[?&]id=([\w-]{10,})/.exec(s); return m ? m[1] : /^[\w-]{10,}$/.test(s) ? s : null; };

async function settings(email) {
  const w = intake.watchOf(email); let rootsProblem = null;
  const propertyRoots = await propertyFolders.roots(email).catch((e) => { rootsProblem = e.message; return []; }); // the page stays usable when the gateway is down
  return { active: !!w?.active, inboxId: w?.inbox_id || null, inboxName: w?.inbox_name || null, archiveId: w?.archive_id || null,
    propertyRoots, rootsProblem, lastRun: w?.last_run || null, lastResult: w?.last_result ? JSON.parse(w.last_result) : null };
}
async function checkFolder(email, ref) {
  const id = folderIdOf(ref); if (!id) throw Object.assign(new Error('Bitte einen Drive-Ordner-Link oder eine Ordner-Id'), { status: 400 });
  const meta = JSON.parse(await gateway.callTool(email, 'google_drive_get_file_metadata', { fileId: id, format: 'json' }));
  if (meta.mimeType !== 'application/vnd.google-apps.folder') throw Object.assign(new Error('Das ist kein Ordner'), { status: 400 });
  return { id, name: meta.name };
}

function buildRouter() {
  const r = express.Router();
  r.get('/dms-meta', (_req, res) => res.json({ tree: categories.tree(), channels: documents.CHANNELS, directions: documents.DIRECTIONS, taxUses: documents.TAX_USES, linkKinds: links.KINDS }));
  // a filter given twice (?q=a&q=b) takes the first value; nothing but text reaches the query
  const one = (v) => (v === undefined ? undefined : String(Array.isArray(v) ? v[0] : v));
  r.get('/documents', wrap((req) => ({ ...documents.list(Object.fromEntries(['q', 'main', 'status', 'type', 'sender', 'link'].map((k) => [k, one(req.query[k])])), user(req)), ai: aiPause.notice() })));
  r.get('/properties', wrap((req) => ({ items: documents.properties(user(req)) })));
  // a document the person may not see does not exist for them (confidential: admins and the owner)
  const visible = (req) => { const d = documents.get(req.params.ref, user(req)); if (!d) throw Object.assign(new Error('Dokument nicht gefunden'), { status: 404 }); return d; };
  const withState = (d) => (d && { ...d, retrying: retry.isRunning(d.id) });
  const idle = (d) => { if (retry.isRunning(d.id)) throw Object.assign(new Error('Das Dokument wird gerade erneut geprüft'), { status: 409 }); return d; };
  // what a person sets by hand is remembered: reading the document again leaves it alone
  const MARK = { unit: 'unit', building: 'unit', contact: 'contact', contract: 'contract', tax_year: 'tax_year' };
  r.get('/documents/:ref', wrap((req) => withState(visible(req))));
  r.get('/documents/:ref/content', wrap(async (req, res) => { const d = visible(req); content.send(res, d, await content.load(req.user.email, d)); }));
  r.post('/documents/:ref/retry', wrap((req, res) => {
    const d = visible(req);
    retry.start(user(req), d);
    res.status(202);
    return withState(documents.get(d.id, user(req)));
  }));
  r.patch('/documents/:ref', wrap(async (req) => {
    const current = idle(visible(req));
    const b = { ...(req.body || {}) }; for (const k of ['file_name_manual', 'status', 'drive_id', 'drive_url', 'folder_id', 'folder_path', 'text_excerpt', 'original_id', 'parent_id', 'pages', 'source_ref', 'plan_name', 'plan_path', 'plan_problem', 'channel', 'content_hash', 'keep_until', 'title_manual', 'hints', 'uncertain', 'size_bytes', 'mime', 'finance_sent', 'finance_tries', 'mail_url', 'mail_subject', 'mail_from', 'mail_id', 'mail_part', 'mail_payment', 'mail_own_scan', 'origin_key']) delete b[k];
    if (b.file_name !== undefined) Object.assign(b, await nameApply.setByHand(current, b.file_name)); // a name typed by hand is never renamed by a template
    const d = documents.update(req.params.ref, b, user(req));
    // the type emptied along with a new category is no choice of the person
    documents.markManual(d.id, Object.keys(b).filter((k) => !['title', 'file_name', 'file_name_manual'].includes(k) && !(k === 'doc_type' && !b.doc_type && b.main_cat !== undefined)));
    return d.status === 'new' && d.channel === 'import' ? imports.plan(req.user.email, d) : d; // a waiting takeover shows its new plan
  }));
  r.post('/documents/:ref/links', wrap(async (req) => { const at = idle(visible(req)); documents.markManual(at.id, [MARK[req.body?.kind]].filter(Boolean)); const d = documents.addLink(req.params.ref, { kind: req.body?.kind, ref: req.body?.ref, label: req.body?.label }, user(req)); return d.status === 'new' && d.channel === 'import' ? imports.plan(req.user.email, d) : d; }));
  r.delete('/documents/:ref/links/:kind/:linkRef', wrap(async (req) => { const at = idle(visible(req)); documents.markManual(at.id, [MARK[req.params.kind]].filter(Boolean)); const d = documents.removeLink(req.params.ref, req.params.kind, req.params.linkRef, user(req)); return d.status === 'new' && d.channel === 'import' ? imports.plan(req.user.email, d) : d; }));
  r.post('/documents/:ref/file', wrap(async (req) => { const d = await intake.place(user(req), idle(visible(req))); return documents.get(d.id, user(req)); }));
  r.post('/documents/:ref/sender-contact', wrap(async (req) => {
    const d = visible(req);
    if (!d.sender_name) throw Object.assign(new Error('Absender fehlt'), { status: 400 });
    const c = await apps.createContact(user(req), { type: 'company', name: d.sender_name, iban: d.sender_iban, roles: ['creditor'] }).catch(async (e) => { if (/IBAN/.test(e.message)) return apps.createContact(user(req), { type: 'company', name: d.sender_name, roles: ['creditor'] }); throw e; });
    documents.markManual(d.id, ['sender_contact']);
    return documents.update(d.id, { sender_contact: c.number }, user(req));
  }));
  r.get('/lookup/contacts', wrap(async (req) => ({ items: await apps.contacts(user(req)) })));
  r.get('/lookup/units', wrap(async (req) => ({ items: await apps.units(user(req)) })));
  r.get('/lookup/contracts', wrap(async (req) => ({ items: await apps.contracts(user(req)) })));
  r.get('/imports', wrap((req) => ({ items: imports.pending(user(req)), job: imports.job(req.user.email) })));
  r.post('/imports/scan', wrap(async (req) => { const f = await checkFolder(req.user.email, req.body?.folder); return { job: await imports.scan(req.user.email, f.id), folder: f.name }; }));
  r.post('/imports/apply', wrap((req) => ({ job: imports.apply(req.user.email, [].concat(req.body?.numbers || []), user(req)) })));
  r.post('/imports/skip', wrap((req) => ({ skipped: imports.skip([].concat(req.body?.numbers || []), user(req)) })));
  // files that stay where they are (lib/adopt.js): in the background, the job says how far it is
  r.get('/imports/adopt', wrap((req) => ({ job: adopt.job(req.user.email) })));
  r.post('/imports/adopt', wrap(async (req, res) => { const job = await adopt.adopt(req.user.email, req.body || {}); res.status(202); return { job }; }));
  r.get('/watch', wrap((req) => settings(req.user.email)));
  r.put('/watch', wrap(async (req) => {
    const email = req.user.email; const b = req.body || {};
    getDb().prepare('INSERT OR IGNORE INTO watch (user_email, role) VALUES (?, ?)').run(email, req.user.role);
    // All folders are checked first, then the roots are set through the skill; only when that worked are inbox and archive saved (all or nothing).
    const inbox = b.inbox !== undefined ? await checkFolder(email, b.inbox) : null;
    const archive = b.archive !== undefined ? (b.archive ? await checkFolder(email, b.archive) : { id: null }) : null;
    if (b.propertyRoots !== undefined) {
      const roots = []; for (const x of [].concat(b.propertyRoots)) roots.push(await checkFolder(email, x.id || x));
      await propertyFolders.setRoots(email, roots.map((f) => ({ id: f.id, label: f.name })));
    }
    if (inbox) getDb().prepare('UPDATE watch SET inbox_id = ?, inbox_name = ? WHERE user_email = ?').run(inbox.id, inbox.name, email);
    if (archive) getDb().prepare('UPDATE watch SET archive_id = ? WHERE user_email = ?').run(archive.id, email);
    if (b.active !== undefined) getDb().prepare('UPDATE watch SET active = ?, role = ? WHERE user_email = ?').run(b.active ? 1 : 0, req.user.role, email);
    return settings(email);
  }));
  r.post('/watch/run', wrap((req) => { if (!intake.watchOf(req.user.email)?.inbox_id) throw Object.assign(new Error('Erst den Eingangsordner wählen'), { status: 400 }); return intake.run(req.user.email); }));
  r.use(nameRoutes.buildRouter({ wrap, user }));
  return r;
}

module.exports = { buildRouter, sameOrigin, folderIdOf };
