'use strict';
/** People in the photos and films of a person (admin only). Recognition, names and pictures stay behind the gateway. */
const express = require('express');
const gateway = require('../lib/gateway');
const bridge = require('../lib/menu-bridge');
const { requireRole } = require('../lib/auth');

const ACTIONS = ['name', 'no', 'remove', 'skip', 'merge', 'rename', 'hide', 'delete', 'undo'];
const SHOW = /^own[0-9a-f]{12}$/;
const int = (v) => Number.isInteger(v) && v > 0;
const list = (v) => Array.isArray(v) && v.length <= 2000 && v.every(int);
// Films are asked for by name, as the tool only takes names.
const namesOf = (v) => Array.isArray(v) && v.length > 0 && v.length <= 8 && v.every((n) => typeof n === 'string' && n.trim() && n.length <= 40);

function buildRouter() {
  const router = express.Router();
  router.use(requireRole('admin'));
  const requireJson = (req, res, next) => (req.is('application/json') ? next() : res.status(415).json({ error: 'Nur JSON' }));
  const bad = (message) => Object.assign(new Error(message), { status: 400 });
  const answer = (fn) => async (req, res) => {
    try { await fn(req, res); } catch (e) { res.status(e.status || 502).json({ error: e.message }); }
  };
  const call = async (tool, args) => JSON.parse(await gateway.call(tool, args));
  // What is saved or hidden has to reach the control page and the Beamer menu at once.
  const refresh = () => bridge.refreshShows().catch((e) => console.error(`[schau] ${e.message}`));
  const numberOf = (req) => { const n = Number(req.params.id); if (!int(n)) throw bad('Das gibt es nicht'); return n; };

  router.get('/', answer(async (_req, res) => res.json(await call('faces_people_list', {}))));
  router.get('/person/:id', answer(async (req, res) => res.json(await call('faces_people_list', { person: numberOf(req), offset: Number(req.query.offset) || 0 }))));
  router.get('/face/:id', answer(async (req, res) => {
    const { jpeg } = await call('faces_people_face', { id: numberOf(req) });
    res.set('Cache-Control', 'private, no-cache').type('image/jpeg').send(Buffer.from(jpeg, 'base64'));
  }));
  router.post('/change', requireJson, answer(async (req, res) => {
    const b = req.body || {};
    if (!ACTIONS.includes(b.action)) throw bad('Diese Aktion gibt es nicht');
    for (const k of ['person', 'group', 'from', 'into', 'undo']) if (b[k] !== undefined && !int(b[k])) throw bad('Ungültige Angabe');
    for (const k of ['faces', 'groups']) if (b[k] !== undefined && !list(b[k])) throw bad('Ungültige Auswahl');
    if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim())) throw bad('Bitte einen Namen eingeben');
    const { action, person, group, groups, faces, from, into, undo, name, birth_year: birth, hidden } = b;
    const args = Object.fromEntries(Object.entries({ action, person, group, groups, faces, from, into, undo, name, birth_year: birth, hidden }).filter(([, v]) => v !== undefined));
    const out = await call('faces_people_set', args);
    if (['hide', 'delete', 'merge', 'rename', 'undo'].includes(action)) await refresh();
    res.json(out);
  }));

  router.get('/films', answer(async (_req, res) => {
    const shows = await call('photoshows_list', {});
    res.json({ films: shows.filter((s) => s.people && !s.draft), music: (await call('photoshows_sources', { kind: 'shooting' })).music });
  }));
  router.post('/film', requireJson, answer(async (req, res) => {
    const { people, mode, from, to, last_years: last, title, music, save, preview } = req.body || {};
    if (!namesOf(people)) throw bad('Bitte mindestens eine Person wählen');
    const args = { people, mode: mode === 'all' ? 'all' : 'any', ...(from ? { from: String(from) } : {}), ...(to ? { to: String(to) } : {}), ...(int(last) ? { last_years: last } : {}),
      ...(title ? { title: String(title).slice(0, 80) } : {}), ...(music ? { music: String(music) } : {}), ...(preview ? { preview: true } : save ? { save: true } : {}) };
    const out = await call('photoshows_person_film', args);
    if (!preview) await refresh();
    res.json(out);
  }));
  router.delete('/films/:id', requireJson, answer(async (req, res) => {
    if (!SHOW.test(req.params.id)) throw bad('Diesen Film gibt es nicht');
    const out = await call('photoshows_remove', { show: req.params.id });
    await refresh();
    res.json(out);
  }));
  return router;
}

module.exports = { buildRouter };
