'use strict';
/** Beamer control. Every write path requires JSON: a foreign form cannot trigger anything this way. */
const express = require('express');
const gateway = require('../lib/gateway');
const bridge = require('../lib/menu-bridge');
const photoStream = require('../lib/photo-stream');
const filmStream = require('../lib/film-stream');
const { MOODS, STATIONS, APPS, KEYS, publicCatalog, videoOf } = require('../lib/catalog');

const clip = (v, n) => String(v ?? '').trim().slice(0, n);
const byId = (list, id) => list.find((x) => x.id === id);

function buildRouter() {
  const router = express.Router();
  let now = null;
  let replay = null; // what lets the current content be restarted
  let resume = null; // what was running before sharing
  let beforeShow = null; // the station a picture show interrupted

  const requireJson = (req, res, next) => (req.is('application/json') ? next() : res.status(415).json({ error: 'Nur JSON' }));
  const action = (fn) => [requireJson, async (req, res) => {
    try {
      const result = await fn(req.body || {});
      if (result?.status) return res.status(result.status).json({ error: result.error });
      return res.json({ ok: true, now, ...result });
    } catch (e) { return res.status(502).json({ error: e.message }); }
  }];
  const bad = (error) => ({ status: 400, error });
  const play = async (tool, args, next) => { await gateway.call(tool, args); now = next; replay = { tool, args }; };
  const stopRadioFirst = async () => { if (now?.kind === 'radio') await gateway.call('beamer_stop_radio').catch(() => {}); };

  router.get('/schedule', async (_req, res) => {
    try { res.json(await bridge.refreshIfStale()); } catch (e) { res.status(502).json({ error: e.message }); }
  });

  router.get('/catalog', (_req, res) => res.json(publicCatalog()));

  router.get('/status', async (_req, res) => {
    let powerState = 'unreachable';
    try { powerState = JSON.parse(await gateway.call('beamer_status')).powerState || powerState; } catch { /* stays unreachable */ }
    res.json({ powerState, now });
  });

  // If radio or a mood is already running, the new one is added: fire crackles, radio plays.
  const currentRadio = () => (now?.kind === 'radio' ? byId(STATIONS, now.id) : now?.radio ? byId(STATIONS, now.radio.id) : null);
  function ambient(mood, station) {
    const args = { video: videoOf(mood), title: mood.label, ...(station ? { radio_url: station.url, station: station.label } : {}) };
    const next = { kind: 'mood', id: mood.id, label: station ? `${mood.label} + ${station.label}` : mood.label, ...(station ? { radio: { id: station.id, label: station.label } } : {}) };
    return play('beamer_play_ambient', args, next);
  }
  const playMood = (mood) => ambient(mood, currentRadio());
  const playOnlyRadio = (station) => play('beamer_play_radio', { url: station.url, title: station.label }, { kind: 'radio', id: station.id, label: station.label });
  const playStation = (station) => (now?.kind === 'mood' ? ambient(byId(MOODS, now.id), station) : playOnlyRadio(station));
  const backToHome = async () => { await gateway.call('beamer_home'); now = null; replay = null; };
  async function leaveMood() {
    const station = currentRadio();
    if (station) await playOnlyRadio(station); else await backToHome();
  }

  router.post('/mood', action(async ({ id }) => {
    const mood = byId(MOODS, id);
    if (!mood) return bad('Unbekannte Stimmung');
    await playMood(mood);
  }));

  router.post('/radio', action(async ({ id }) => {
    const station = byId(STATIONS, id);
    if (!station) return bad('Unbekannter Sender');
    await playStation(station);
  }));

  router.post('/radio/stop', action(async () => {
    if (now?.kind === 'mood') await ambient(byId(MOODS, now.id), null);
    else { await gateway.call('beamer_stop_radio'); now = null; }
  }));

  router.post('/youtube', action(async ({ video }) => {
    const v = clip(video, 300);
    if (!v) return bad('YouTube-Link fehlt');
    await stopRadioFirst();
    await play('beamer_play_youtube', { video: v }, { kind: 'youtube', label: 'YouTube-Video' });
  }));

  router.post('/text', action(async ({ title, text }) => {
    const t = clip(title, 200);
    if (!t) return bad('Text fehlt');
    await play('beamer_show_text', { title: t, text: clip(text, 1000) }, { kind: 'text', label: t });
  }));

  router.post('/url', action(async ({ url }) => {
    const u = clip(url, 2000);
    if (!/^https:\/\//i.test(u)) return bad('Nur https-Adressen');
    await play('beamer_show_url', { url: u }, { kind: 'url', label: u.replace(/^https:\/\//i, '').slice(0, 60) });
  }));

  router.post('/app', action(async ({ app }) => {
    if (!APPS.includes(app)) return bad('Unbekannte App');
    await stopRadioFirst();
    await play('beamer_open_app', { app }, { kind: 'app', id: app, label: app });
  }));

  router.post('/share/start', action(async ({ offer, kind }) => {
    if (typeof offer !== 'string' || !offer.startsWith('v=0') || offer.length > 24000) return bad('Angebot ungültig');
    if (now?.kind !== 'share') resume = now && replay ? { now, replay } : null;
    const session = await gateway.call('beamer_share_start', { offer });
    now = { kind: 'share', label: kind === 'camera' ? 'Kamera' : 'Bildschirmfreigabe' };
    return { session };
  }));

  // Stop depending on content: end radio in BH Home, everything else ends by jumping to the home page.
  async function stopAll() {
    if (now?.kind === 'share') { await endShare(); return; }
    await gateway.call('beamer_home');
    now = null;
  }
  router.post('/stop', action(stopAll));

  router.post('/share/answer', action(async ({ session }) => {
    if (typeof session !== 'string' || !/^[0-9a-f]{18}$/.test(session)) return bad('Sitzung ungültig');
    return { answer: await gateway.call('beamer_share_answer', { session }) };
  }));

  // After sharing, whatever ran before resumes.
  async function endShare() {
    const back = resume; resume = null;
    if (back) { await gateway.call(back.replay.tool, back.replay.args); now = back.now; replay = back.replay; return; }
    await gateway.call('beamer_stop_radio');
    now = null; replay = null;
  }
  router.post('/share/stop', action(endShare));

  router.post('/key', action(async ({ key }) => {
    if (!KEYS.includes(key)) return bad('Unbekannte Taste');
    await gateway.call('beamer_press', { key });
    if (key === 'KEY_HOME') now = null;
  }));

  router.post('/power', action(async ({ state }) => {
    if (state !== 'on' && state !== 'off') return bad('Ein oder Aus');
    await gateway.call('beamer_power', { state });
    if (state === 'off') now = null; else gateway.call('beamer_home').catch(() => {});
  }));

  router.post('/shows/play', action(async ({ id }) => {
    const show = byId(bridge.shows(), id);
    if (!show) return bad('Diese Bilderschau gibt es nicht');
    const station = currentRadio(); if (now?.kind !== 'show') beforeShow = station;
    await play('beamer_play_photos', { show: show.id }, { kind: 'show', id: show.id, label: show.label });
  }));
  // The Beamer reports the end of a show; the station from before goes on.
  const showEnded = () => (beforeShow ? playOnlyRadio(beforeShow) : backToHome());

  router.commands = {
    radio: (id) => { const s = byId(STATIONS, id); return s ? playStation(s) : null; },
    mood: (id) => { const m = byId(MOODS, id); return m ? playMood(m) : null; },
    back: () => (now?.kind === 'mood' ? leaveMood() : now?.kind === 'show' ? showEnded() : null),
    stop: stopAll,
    refresh: () => bridge.refreshIfStale(),
    temp: heatingCommand,
    photos: photoStream.handle,
    film: (id) => { filmStream.handle(id); }, // runs on in the background
    radiooff: () => (now?.kind === 'mood' ? ambient(byId(MOODS, now.id), null) : null),
  };
  return router;
}

// Setpoint change from the remote: room ID, then half degrees or p for back to schedule.
async function heatingCommand(id) {
  const m = /^(\d+)t(p|\d+)$/.exec(id);
  if (!m) return;
  try {
    await gateway.call('netatmo_set_room', m[2] === 'p' ? { room: m[1], backToPlan: true } : { room: m[1], temp: Number(m[2]) / 2 });
  } catch (e) { console.error(`[netatmo] ${e.message}`); }
  await bridge.refreshRooms().catch(() => {});
  setTimeout(() => bridge.refreshRooms().catch(() => {}), 10_000).unref();
}

module.exports = { buildRouter, heatingCommand };
