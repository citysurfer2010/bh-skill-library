'use strict';
/** The right column of a chat: ticking and removing the plan, and the documents among its results for the viewer. */
const express = require('express');
const store = require('../lib/store');
const documents = require('../lib/documents');
const { results } = require('../lib/side');

function build(owned) {
  const r = express.Router();
  r.patch('/chats/:id/steps/:position', owned, (req, res) => (store.setStepDone(req.chat.id, Number(req.params.position), req.body?.done === true)
    ? res.status(204).end() : res.status(404).json({ error: 'Schritt nicht gefunden' })));
  r.delete('/chats/:id/steps', owned, (req, res) => { store.setSteps(req.chat.id, []); res.status(204).end(); });
  // Only files that belong to this chat, read as the person looking.
  r.get('/chats/:id/documents/:file/content', owned, async (req, res) => {
    const found = results(req.chat.id).find((x) => x.file === req.params.file);
    if (!found) return res.status(404).json({ error: 'Dieses Dokument gehört nicht zu dem Gespräch' });
    try { return documents.send(res, found.title, await documents.load(req.user.email, found.file)); } catch (e) {
      if (!e.status) console.error(`[zottel] Dokument: ${e.message}`);
      return res.status(e.status || 502).json({ error: e.status ? e.message : 'Das Dokument ließ sich nicht laden. Bitte in Google öffnen.' });
    }
  });
  return r;
}

module.exports = { build };
