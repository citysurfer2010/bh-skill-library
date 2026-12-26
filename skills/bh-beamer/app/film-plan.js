// What a scene of the film needs and how long it stays.
window.BHFilmPlan = (function () {
  'use strict';
  function copy(o, more) { var out = {}; Object.keys(o).forEach(function (k) { out[k] = o[k]; }); Object.keys(more).forEach(function (k) { out[k] = more[k]; }); return out; }
  function still(film, k) { var m = film.media[k]; return m && m.type === 'clip' && typeof m.still === 'number' ? m.still : null; }
  // Every medium of a scene, with the last picture of each clip.
  function keys(film, scene) {
    var out = [];
    ((scene && scene.media) || []).forEach(function (k) { out.push(k); if (still(film, k) !== null) out.push(still(film, k)); });
    return out;
  }
  // What can be shown: a clip brings its last picture along, and that picture stands in if the clip is gone.
  function items(film, scene, media) {
    return (scene.media || []).map(function (k) {
      var m = film.media[k]; var item = media.get(k); var last = still(film, k) === null ? null : media.get(still(film, k));
      if (!m || m.type !== 'clip') return item;
      var size = last ? { w: last.meta.w, h: last.meta.h } : {};
      if (item) return copy(item, { meta: copy(item.meta, size), still: last, bg: last && last.bg });
      return last && copy(last, { meta: copy(m, copy(size, { type: 'photo' })) });
    }).filter(Boolean);
  }
  function beat(film, music) { var m = film.music; return m && m.bpm > 0 && music ? { length: 60000 / m.bpm, offset: m.offset_ms || 0 } : null; }
  function duration(film, scene, grid, factor) {
    var n = Number(scene.beats) || 4; var bpm = film.music && film.music.bpm;
    var ms = (bpm > 0 ? n * 60000 / bpm : n * 1000) * factor;
    (scene.media || []).forEach(function (k) { var m = film.media[k]; if (m && m.type === 'clip' && m.ms) ms = Math.max(ms, Math.min(8000, m.ms)); });
    return grid ? Math.max(2, Math.round(ms / grid.length)) * grid.length : Math.max(2000, ms);
  }
  // Changes fall on the beat.
  function onBeat(grid, t) { return grid ? grid.offset + Math.round((t - grid.offset) / grid.length) * grid.length : t; }
  // The licence of the music asks for its artist to be named.
  function credit(m) { return m && m.src === 'film' ? 'Musik: ' + [m.title, m.artist].filter(Boolean).join(', ') + (m.license ? ' (' + m.license + ')' : '') : ''; }
  return { keys: keys, items: items, beat: beat, duration: duration, onBeat: onBeat, credit: credit };
})();
