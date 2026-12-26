// While a film runs: no screen saver, and a few numbers about how smoothly the Beamer played it. No names, no pictures.
window.BHFilmWatch = function () {
  'use strict';
  var frames = 0; var time = 0; var gap = 0; var last = 0; var paused = false; var handle = null; var sent = false; var errors = [];
  function saver(on) {
    try { var a = window.webapis.appcommon; a.setScreenSaver(a.AppCommonScreenSaverState[on ? 'SCREEN_SAVER_ON' : 'SCREEN_SAVER_OFF']); } catch (e) { /* not on this device */ }
  }
  function frame(now) {
    if (last && !paused) { var d = now - last; time += d; frames++; if (d > gap) gap = d; }
    last = now;
    handle = window.requestAnimationFrame(frame);
  }
  function memory() {
    var out = '';
    try { out += '-heap' + Math.round(window.performance.memory.usedJSHeapSize / 1e6); } catch (e) { /* unknown */ }
    try { out += '-free' + Math.round(window.tizen.systeminfo.getAvailableMemory() / 1e6); } catch (e) { /* unknown */ }
    return out;
  }
  saver(false);
  if (window.requestAnimationFrame) handle = window.requestAnimationFrame(frame);
  return {
    pause: function (on) { paused = on; last = 0; },
    error: function (code) { errors.push(String(code).toLowerCase().replace(/[^a-z0-9]/g, '')); },
    // Once per film, in letters, digits and dashes only.
    report: function (skipped) {
      if (sent || !time) return null;
      sent = true;
      return 'film-fps' + Math.round(frames * 1000 / time) + '-gap' + Math.round(gap) + '-skip' + skipped + '-clip' + errors.length +
        (errors.length ? '-' + errors.slice(0, 5).join('-') : '') + memory();
    },
    stop: function () { if (handle && window.cancelAnimationFrame) window.cancelAnimationFrame(handle); handle = null; saver(true); }
  };
};
