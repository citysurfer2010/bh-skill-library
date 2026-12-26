'use strict';
/** Picture shows: list, building blocks, save and delete. The show itself is found and stored by the photoshows skill. */
const express = require('express');
const gateway = require('../lib/gateway');
const bridge = require('../lib/menu-bridge');

const ID = /^[a-z0-9]{1,40}$/;

function buildRouter() {
  const router = express.Router();
  const requireJson = (req, res, next) => (req.is('application/json') ? next() : res.status(415).json({ error: 'Nur JSON' }));
  const answer = (fn, status = 200) => async (req, res) => {
    try { res.status(status).json(await fn(req)); } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
  };
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const idOf = (req) => { if (!ID.test(req.params.id)) throw bad('Diese Bilderschau gibt es nicht'); return req.params.id; };
  // Saved means visible at once, on the Beamer as well.
  async function write(tool, args) {
    const result = JSON.parse(await gateway.call(tool, args));
    await bridge.refreshShows().catch((e) => console.error(`[schau] ${e.message}`));
    return result;
  }
  const input = ({ title, parts, per_part: per, music } = {}) => {
    if (typeof title !== 'string' || !title.trim()) throw bad('Bitte einen Namen eingeben');
    if (!Array.isArray(parts) || !parts.length || !parts.every((p) => ID.test(p))) throw bad('Bitte mindestens ein Ereignis oder Album auswählen');
    return { title, parts, per_part: Number(per) || 12, music: String(music || 'relax') };
  };

  // Drafts and the numbers of persons stay on the server; a person film only says that it is one.
  const visible = ({ people, draft: _, ...show }) => (people ? { ...show, personal: true } : show);
  router.get('/', answer(async () => ({ shows: (bridge.shows().length ? bridge.shows() : await bridge.refreshShows()).filter((s) => !s.draft).map(visible) })));
  router.get('/sources', answer(async () => JSON.parse(await gateway.call('photoshows_sources', {}))));
  router.post('/', requireJson, answer((req) => write('photoshows_save', input(req.body)), 201));
  router.put('/:id', requireJson, answer((req) => write('photoshows_save', { show: idOf(req), ...input(req.body) })));
  router.delete('/:id', requireJson, answer((req) => write('photoshows_remove', { show: idOf(req) })));
  return router;
}

module.exports = { buildRouter };
