'use strict';
/**
 * Music of a film: a freely licensed piece from the list (music.json, loaded by setup/setup-music.sh), never the
 * same twice in a row. Without a file on this server the web radio of the show plays as before.
 */
const fs = require('fs');
const path = require('path');
const radio = require('./photo-music.js');
const LIST = require('../music.json');

const THEMES = { piano: 'shooting', apresski: 'ski', christmas: 'christmas', chillout: 'summer', lovesongs: 'summer', relax: 'travel' };
const dir = () => process.env.BH_MUSIC_DIR || path.join(process.env.BH_FAMILY_DIR || '.', 'music');
const stateFile = () => path.join(dir(), 'last.json');

/** { music, file }: music is what the Beamer gets (or null), file the piece to deliver. */
function pick(show, seconds, random) {
  if (show.music === 'none') return { music: null, file: null };
  const theme = show.type === 'own' ? THEMES[show.music] : show.kind;
  const present = LIST.filter((m) => m.kind === theme && fs.existsSync(path.join(dir(), m.file)));
  if (!present.length) {
    const station = radio.of(show.music);
    return { music: station.url ? { label: station.label, url: station.url } : null, file: null };
  }
  let last = '';
  try { last = JSON.parse(fs.readFileSync(stateFile(), 'utf8')).last; } catch { /* first film */ }
  const other = present.length > 1 ? present.filter((m) => m.file !== last) : present;
  const long = other.filter((m) => m.duration_ms >= seconds * 1000);
  // One long piece must not play every other time: a film is cut to the length of its music instead.
  const fair = other.filter((m) => m.duration_ms >= 150_000);
  const pool = long.length > 1 ? long : fair.length ? fair : other;
  const m = pool[Math.floor(random() * pool.length)];
  try { fs.writeFileSync(stateFile(), JSON.stringify({ last: m.file }), { mode: 0o600 }); } catch { /* read-only folder: may repeat */ }
  return { music: { title: m.title, artist: m.artist, bpm: m.bpm, offset_ms: m.offset_ms, duration_ms: m.duration_ms, license: m.license, src: 'film' }, file: path.join(dir(), m.file) };
}

module.exports = { pick, LIST };
