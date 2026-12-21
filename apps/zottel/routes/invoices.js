'use strict';
/**
 * /api/invoices: "Rechnungen erkennen" on "Mein Zottel" (21.12.2026). On/off, the Drive inbox folder (link or id,
 * checked to be a folder), "Jetzt prüfen". Switching on asks the finance app first whether this user may use it.
 */
const express = require('express');
const invoices = require('../lib/invoices');
const finance = require('../lib/finance-client');
const gateway = require('../lib/gateway');
const { sameOrigin } = require('./chat');

const FOLDER_LINK = /(?:folders\/|id=)([\w-]{10,})/;
const folderIdOf = (v) => { const s = String(v || '').trim(); return (FOLDER_LINK.exec(s) || [])[1] || (/^[\w-]{10,}$/.test(s) ? s : null); };
const view = (email) => ({ ...invoices.settings(email), query: invoices.QUERY, folders: invoices.FOLDERS, financeUrl: '/finance/payments' });

function buildRouter() {
  const r = express.Router();
  r.use(sameOrigin);
  r.get('/', (req, res) => res.json(view(req.user.email)));
  r.put('/', async (req, res) => {
    const b = req.body || {}; const email = req.user.email; const patch = { role: req.user.role === 'admin' ? 'admin' : 'user' };
    try {
      if (b.active === true && !(await finance.may(email, patch.role))) return res.status(403).json({ error: 'Du hast keinen Zugang zu den Finanzen. Ein Admin kann dich dort freigeben.' });
      if (b.active !== undefined) patch.active = !!b.active;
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
      return res.json(view(email));
    } catch (e) { return res.status(502).json({ error: e.message }); }
  });
  r.post('/run', async (req, res) => {
    if (!invoices.settings(req.user.email).active) return res.status(409).json({ error: 'Erst einschalten' });
    invoices.save(req.user.email, { role: req.user.role === 'admin' ? 'admin' : 'user' });
    const result = await invoices.run(req.user.email);
    return res.json({ ...view(req.user.email), result });
  });
  return r;
}

module.exports = { buildRouter, folderIdOf };
