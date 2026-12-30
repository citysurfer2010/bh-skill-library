'use strict';
/** Status and tracking number of letters that are under way, asked every 30 minutes; delivered gets its date. */
const { getDb, nowIso, addEvent } = require('./db');
const gateway = require('./gateway');
const { providerState } = require('./rules');

const DAYS = 45; // ordinary letters are never reported as delivered: after this nobody asks any more
const delivered = (s) => /zugestellt|delivered|ausgeliefert/i.test(s || '') && !/nicht|not /i.test(s);

async function refresh(now = new Date()) {
  const since = new Date(now - DAYS * 86_400_000).toISOString();
  const open = getDb().prepare("SELECT * FROM deliveries WHERE channel = 'post' AND state IN ('gesendet', 'angehalten') AND external_id <> '' AND sent_at > ? ORDER BY id").all(since);
  const changed = new Map();
  for (const d of open) {
    let job;
    try { job = JSON.parse(await gateway.callTool(d.actor, 'letterxpress_job', { id: Number(d.external_id) })); } catch (e) { console.error(`[dispatch] Status ${d.external_id}: ${e.message}`); continue; }
    if (!job) { console.error(`[dispatch] Status ${d.external_id}: keine Antwort`); continue; }
    const letter = job.letters?.[0] || {};
    const set = {};
    if (letter.tracking && letter.tracking !== d.tracking) set.tracking = letter.tracking;
    if (job.status === 'canceled') set.state = 'storniert';
    else if (delivered(letter.trackingStatus)) Object.assign(set, { state: 'zugestellt', delivered_at: now.toISOString(), error: '' });
    else {
      const stand = providerState(job.status);
      if (stand.state !== d.state || stand.error !== d.error) Object.assign(set, stand);
      // a held letter leaves only now: sent_at so far was the day it was handed to the provider
      if (d.state === 'angehalten' && stand.state === 'gesendet') set.sent_at = now.toISOString();
    }
    if (!Object.keys(set).length) continue;
    const row = { ...set, updated_at: nowIso() };
    getDb().prepare(`UPDATE deliveries SET ${Object.keys(row).map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND state = ?`).run(...Object.values(row), d.id, d.state);
    const said = { zugestellt: 'Brief zugestellt', storniert: 'Brief bei LetterXpress storniert', angehalten: `Brief: ${set.error}`, gesendet: 'Brief geht beim Anbieter wieder seinen Weg' }[set.state];
    addEvent(d.shipment_id, 'system', said || `Sendungsnummer ${set.tracking}`);
    changed.set(d.shipment_id, d.actor);
  }
  return changed;
}

module.exports = { refresh, delivered };
