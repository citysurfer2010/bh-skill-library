'use strict';
/** Memory films: asks for the storyboard, then keeps the display service fed until the film is left. */
const gateway = require('./gateway');

const ID = /^(s[0-9a-f]{12}|series[a-z]{1,20}|own[0-9a-f]{12})$/;
const MAX_FAILURES = 4;
const PAUSE = { idle: 200, retry: 5000, error: 3000 };
let run = 0; let last = 0; let stopping = Promise.resolve(); let pause = (ms) => new Promise((r) => setTimeout(r, ms));
const lastActive = () => last;
const reset = (wait) => { run++; last = 0; stopping = Promise.resolve(); if (wait) pause = wait; };

/** One step after the other; a newer film ends this loop. */
async function feed(mine, show) {
  await stopping; // a stop sent before must not arrive after this start and end the new film
  if (mine !== run) return;
  const film = JSON.parse(await gateway.call('photos_film', { show }));
  if (!film.film) return;
  for (let failures = 0; mine === run && failures < MAX_FAILURES;) {
    try {
      const result = JSON.parse(await gateway.call('photos_film_step', { film: film.film }));
      if (result.done || mine !== run) return; // left meanwhile: the answer of the old film does not count
      failures = 0;
      // Also while nothing is to load: the Beamer asked lately, so the night work stays away.
      if (result.delivered || result.active) last = Date.now();
      if (!result.delivered) await pause(result.retry ? PAUSE.retry : PAUSE.idle);
    } catch (e) { failures++; console.error(`[film] ${e.message}`); await pause(PAUSE.error); }
  }
}

/** Called for the Beamer's request; returns at once, so that the remote control is never held up. */
function handle(show) {
  // Left with "back": the loop ends and a film that is still being built is given up.
  if (show === 'stop') {
    run++; last = 0;
    stopping = gateway.call('photos_film', { show }).catch((e) => console.error(`[film] ${e.message}`));
    return stopping;
  }
  if (!ID.test(String(show))) return null;
  last = Date.now();
  return feed(++run, show).catch((e) => console.error(`[film] ${e.message}`));
}

module.exports = { handle, lastActive, reset };
