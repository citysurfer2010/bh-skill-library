'use strict';
/**
 * /api/invoices: "Rechnungen erkennen" on "Mein Zottel" (21.12.2026). On/off, the Drive inbox folder (link or id,
 * checked to be a folder), "Jetzt prüfen". Switching on asks the finance app first whether this user may use it.
 */
const express = require('express');
const invoices = require('../lib/invoices');
const finance = require('../lib/finance-client');
const mailDocuments = require('../lib/mail-documents');
const documentStore = require('../lib/mail-doc-store');
const senders = require('../lib/mail-senders');
const labels = require('../lib/mail-labels');
const { unclear } = require('../lib/seen');
const { mailUrl } = require('../lib/mail-dms');
const gateway = require('../lib/gateway');
const { sameOrigin } = require('./chat');

const FOLDER_LINK = /(?:folders\/|id=)([\w-]{10,})/;
const folderIdOf = (v) => { const s = String(v || '').trim(); return (FOLDER_LINK.exec(s) || [])[1] || (/^[\w-]{10,}$/.test(s) ? s : null); };
const view = (email, shown) => ({ ...invoices.settings(email), query: invoices.QUERY, folders: invoices.FOLDERS, financeUrl: '/finance/payments', check: unclear(email).map((id) => mailUrl(email, id)),
  documents: { ...documentStore.view(email, shown), running: mailDocuments.running(email) } });
const WAIT_MS = 20_000; // scans take longer: the page then says that Zottel is still at it
const soon = (work) => Promise.race([work, new Promise((done) => { setTimeout(done, WAIT_MS).unref(); })]);

function buildRouter() {
  const r = express.Router();
  r.use(sameOrigin);
  r.get('/', (req, res) => res.json(view(req.user.email, req.query.show)));
  r.put('/', async (req, res) => {
    const b = req.body || {}; const email = req.user.email; const patch = { role: req.user.role === 'admin' ? 'admin' : 'user' };
    try {
      if (b.active === true && !(await finance.may(email, patch.role))) return res.status(403).json({ error: 'Du hast keinen Zugang zu den Finanzen. Ein Admin kann dich dort freigeben.' });
      if (b.active !== undefined) patch.active = !!b.active;
      const addresses = b.alwaysFrom === undefined ? null : senders.clean(b.alwaysFrom); // stored only when all of it is fine
      if (b.folder !== undefined) {
        if (!String(b.folder).trim()) Object.assign(patch, { folderId: null, folderName: null, doneId: null, skipId: null });
        else {
          const id = folderIdOf(b.folder);
          if (!id) return res.status(400).json({ error: 'Bitte den Link eines Drive-Ordners einfügen' });
          const meta = JSON.parse(await gateway.callTool(email, 'google_drive_get_file_metadata', { fileId: id, format: 'json' }));
          if (meta.mimeType !== 'application/vnd.google-apps.folder') return res.status(400).json({ error: 'Der Link zeigt nicht auf einen Ordner' });
          Object.assign(patch, { folderId: id, folderName: String(meta.name || 'Ordner').slice(0, 120), doneId: null, skipId: null });
        }
      }
      invoices.save(email, patch);
      if (addresses) {
        const before = senders.list(email);
        documentStore.revisit(email, senders.save(email, addresses).filter((a) => !before.includes(a)));
      }
      return res.json(view(email));
    } catch (e) { return res.status(e.status || 502).json({ error: e.message }); }
  });
  // "Doch ablegen" for a mail that was left out: the same way as the label "DMS/Ablegen".
  r.post('/file', async (req, res) => {
    const email = req.user.email; const row = documentStore.get(email, String(req.body?.id || ''));
    if (!invoices.settings(email).active) return res.status(409).json({ error: 'Erst einschalten' });
    if (!row) return res.status(404).json({ error: 'Diese Mail kennt Zottel nicht' });
    if (!documentStore.canFile(row)) return res.status(409).json({ error: 'Diese Mail ist schon in Arbeit oder abgelegt' });
    try {
      if (!row.spam) await gateway.callTool(email, 'google_gmail_setLabels', { messageId: row.id, add: [labels.ORDER], remove: [] });
    } catch (e) { return res.status(502).json({ error: e.message }); }
    mailDocuments.order(email, { id: row.id, subject: row.subject, from: row.sender }, false);
    await soon(mailDocuments.run(email, { search: false }));
    return res.json(view(email));
  });
  r.post('/run', async (req, res) => {
    if (!invoices.settings(req.user.email).active) return res.status(409).json({ error: 'Erst einschalten' });
    invoices.save(req.user.email, { role: req.user.role === 'admin' ? 'admin' : 'user' });
    const result = await invoices.run(req.user.email);
    await soon(mailDocuments.run(req.user.email));
    return res.json({ ...view(req.user.email), result });
  });
  return r;
}

module.exports = { buildRouter, folderIdOf };
