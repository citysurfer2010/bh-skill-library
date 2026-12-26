'use strict';
/** Will the pictures arrive in time? If not, fewer of them stay a little longer on the screen. */

const PASS_S = 0.3; // handing one stored medium on
const PARALLEL = 0.65; // two are loaded at a time, the Synology is small: not quite half the time each
// [share of the pictures, how much longer a scene stands]; never shorter than the beat allows.
const VARIANTS = [[1, 1], [1, 1.25], [0.75, 1.25], [0.6, 1.5], [0.45, 1.5], [0.35, 2], [0.25, 3]];

/** Plays the delivery through: every scene's media must be there when it is due. The film starts with the first. */
function onTime(film, sources, { loadS, stored }) {
  const bpm = film.music?.bpm; const seen = new Set();
  const cost = (k) => (sources[k].type === 'photo' && !stored(sources[k].path) ? loadS * PARALLEL + PASS_S : PASS_S);
  let ready = film.music?.src === 'film' ? PASS_S : 0; let start = null; let played = 0;
  for (const scene of film.scenes) {
    for (const k of scene.media.flatMap((m) => [m, film.media[m].still]).filter((m) => m !== undefined)) if (!seen.has(k)) { seen.add(k); ready += cost(k); }
    if (start === null) start = ready;
    else if (ready > start + played) return false;
    played += scene.beats * (bpm ? 60 / bpm : 1);
  }
  return true;
}

/** make(share, slow) builds { film, sources }; the first variant that plays through, else the lightest one. */
function fitting(make, delivery) {
  let made = null;
  for (const [share, slow] of VARIANTS) {
    made = make(share, slow);
    if (onTime(made.film, made.sources, delivery)) break;
  }
  return made;
}

module.exports = { onTime, fitting };
