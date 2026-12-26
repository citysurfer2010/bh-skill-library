'use strict';
/** Sorting photos into private, work and paperwork (admin only). The pictures and their topics live with the face index, behind the gateway. */
const express = require('express');
const gateway = require('../lib/gateway');
const { requireRole } = require('../lib/auth');

const ID = /^[a-f0-9]{20}$/;

function buildRouter() {
  const router = express.Router();
  router.use(requireRole('admin'));
  const requireJson = (req, res, next) => (req.is('application/json') ? next() : res.status(415).json({ error: 'Nur JSON' }));
  const answer = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
  };
  const call = async (tool, args) => JSON.parse(await gateway.call(tool, args));
  const bad = (message) => Object.assign(new Error(message), { status: 400 });

  router.get('/status', answer(async (_req, res) => res.json(await call('faces_topic_status'))));
  router.get('/', answer(async (req, res) => {
    const { view = 'work', month, offset } = req.query;
    res.json(await call('faces_topic_list', { view: String(view), ...(month ? { month: String(month) } : {}), offset: Number(offset) || 0 }));
  }));
  router.get('/thumb/:id', answer(async (req, res) => {
    if (!ID.test(req.params.id)) throw bad('Dieses Bild gibt es nicht');
    const large = req.query.size === 'large'; // the large view: fetched when opened, kept nowhere
    const { jpeg } = await call('faces_topic_thumb', { id: req.params.id, ...(large ? { large } : {}) });
    // Asked again every time: after a change of role or topic the browser must not serve it from its own store.
    res.set('Cache-Control', large ? 'no-store' : 'private, no-cache').type('image/jpeg').send(Buffer.from(jpeg, 'base64'));
  }));
  router.post('/set', requireJson, answer(async (req, res) => {
    const { topic, ids, day, view } = req.body || {};
    if (!['private', 'work', 'paper'].includes(topic)) throw bad('Bitte „Privat“ oder „Beruflich“ wählen');
    if (day === undefined && !(Array.isArray(ids) && ids.length && ids.length <= 2000 && ids.every((i) => ID.test(i)))) throw bad('Bitte Bilder auswählen');
    res.json(await call('faces_topic_set', { topic, ...(day === undefined ? { ids } : { day: String(day), view: String(view) }) }));
  }));
  router.post('/undo', requireJson, answer(async (req, res) => res.json(await call('faces_topic_undo', { undo: Number(req.body?.undo) || 0 }))));
  return router;
}

module.exports = { buildRouter };
