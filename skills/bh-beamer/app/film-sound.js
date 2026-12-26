// Music and clock of a film. The music plays through Web Audio, because the Beamer has only one media player and the
// clips need it. The audio clock leads the film; without a music file a plain timer takes over.
window.BHFilmSound = function () {
  'use strict';
  var RATE = 32000; var DUCK = 0.22; var FULL = 0.9; var LOAD_MS = 40000; var BUSY_RETRIES = 3; var BUSY_MS = 2000;
  var AC = window.AudioContext || window.webkitAudioContext;
  var retry = null; var tries = 0; var ctx = null; var gain = null; var buffer = null; var source = null; var xhr = null; var dead = false;
  var t0 = 0; var held = 0; var heldAt = 0; var paused = false; var running = false; var ducked = false; var ending = false;

  function ramp(to, secs) {
    if (!gain) return;
    var now = ctx.currentTime;
    gain.gain.cancelScheduledValues(now); gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(to, now + secs);
  }
  // Decoding at a lower rate keeps a whole song at a size the Beamer can hold.
  function decode(data, done) {
    var Off = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    var off = new Off(2, RATE, RATE);
    off.decodeAudioData(data, function (b) { done(b); }, function () { done(null); });
  }
  return {
    load: function (url, done) {
      var finished = false;
      var end = function (ok) { if (!finished && !dead) { finished = true; done(ok); } };
      if (!AC) { done(false); return; }
      var self = this;
      xhr = new XMLHttpRequest(); xhr.open('GET', url); xhr.responseType = 'arraybuffer'; xhr.timeout = LOAD_MS;
      xhr.onload = function () {
        // 503: the server has not fetched the song yet.
        if (xhr.status === 503 && tries++ < BUSY_RETRIES) { retry = setTimeout(function () { self.load(url, done); }, BUSY_MS); return; }
        if (xhr.status !== 200 || !xhr.response) { end(false); return; }
        var data = xhr.response; xhr = null;
        // A film that was left while its song was unpacked must not keep it.
        decode(data, function (b) { if (!dead) buffer = b; end(!!b); });
      };
      xhr.onerror = xhr.ontimeout = function () {
        if (tries++ < BUSY_RETRIES) retry = setTimeout(function () { self.load(url, done); }, BUSY_MS); else end(false);
      };
      xhr.send();
    },
    // beat: { length, offset } in ms, so that the song can repeat without leaving the beat.
    start: function (beat) {
      running = true; held = 0; paused = false; ending = false; ducked = false;
      if (!buffer) { t0 = performance.now(); return; }
      if (!ctx) ctx = new AC();
      if (ctx.resume) ctx.resume();
      if (source) { try { source.stop(); source.disconnect(); gain.disconnect(); } catch (e) { /* already stopped */ } }
      gain = ctx.createGain(); gain.gain.value = 0; gain.connect(ctx.destination);
      source = ctx.createBufferSource(); source.buffer = buffer; source.loop = true;
      if (beat) {
        var from = beat.offset / 1000; var bar = beat.length * 4 / 1000; var bars = Math.floor((buffer.duration - from) / bar);
        if (bars > 1) { source.loopStart = from; source.loopEnd = from + bars * bar; }
      }
      source.connect(gain); t0 = ctx.currentTime; source.start(0); ramp(FULL, 2.5);
    },
    now: function () {
      if (!running) return 0;
      if (source) return (ctx.currentTime - t0) * 1000;
      return (paused ? heldAt : performance.now()) - t0 - held;
    },
    pause: function (on) {
      if (paused === on) return;
      paused = on;
      if (source) { if (on) ctx.suspend(); else ctx.resume(); return; }
      if (on) heldAt = performance.now(); else held += performance.now() - heldAt;
    },
    // Quieter while a clip with its own sound runs.
    duck: function (on) { if (ducked === on || ending) return; ducked = on; ramp(on ? DUCK : FULL, on ? 0.6 : 1.4); },
    fadeOut: function (secs) { ending = true; ramp(0, secs); },
    // Back from the end card into the film.
    fadeIn: function () { if (ending) { ending = false; ducked = false; ramp(FULL, 1); } },
    hasMusic: function () { return !!buffer; },
    stop: function () {
      dead = true; running = false;
      clearTimeout(retry);
      if (xhr) xhr.abort();
      if (source) { try { source.stop(); source.disconnect(); } catch (e) { /* already stopped */ } }
      if (ctx) { try { ctx.close(); } catch (e) { /* already closed */ } }
      ctx = source = buffer = gain = null;
    }
  };
};
