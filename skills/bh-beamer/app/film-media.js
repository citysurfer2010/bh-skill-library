// Loads the pictures and clips of a film ahead of time and decodes them before they are needed. Old JavaScript for Tizen 5.5.
window.BHFilmMedia = function (base, media, onChange) {
  'use strict';
  var PARALLEL = 2; var TIMEOUT_MS = 40000; var WAIT_MAX_MS = 45000; var RETRIES = 8; var AGAIN_MS = 15000; var RETRY_MS = 2500; var CLIPS_KEPT = 4;
  var items = {}; var queue = []; var active = 0; var dead = false; var clipOrder = [];

  var backdrop = window.BHFilmFrames.backdrop;
  // lost: the network failed, not the medium. It is asked for again later.
  function settle(k, state, lost) { var it = items[k]; if (!it || dead) return; it.state = state; it.lost = !!lost; it.failedAt = Date.now(); onChange(k); }
  function decode(k) {
    var it = items[k]; var img = new Image();
    img.src = it.url;
    img.decode().then(function () {
      if (dead || items[k] !== it) return;
      it.img = img; it.w = img.naturalWidth; it.h = img.naturalHeight; if (!it.bg) it.bg = backdrop(img, img.naturalWidth, img.naturalHeight); settle(k, 'ready');
    }, function () { settle(k, 'missing'); });
  }
  function fetchOne(k) {
    var it = items[k]; var x = new XMLHttpRequest(); it.xhr = x; active++; it.since = it.since || Date.now();
    function done() { active--; it.xhr = null; pump(); }
    function later() {
      done();
      if (dead || items[k] !== it) return;
      // A medium that does not come is given up, so that the film never stays stuck.
      if (++it.tries > RETRIES || Date.now() - it.since > WAIT_MAX_MS) { settle(k, 'missing', true); return; }
      it.timer = setTimeout(function () { queue.unshift(k); pump(); }, RETRY_MS * Math.min(3, it.tries));
    }
    x.open('GET', base + '/' + k); x.responseType = 'blob'; x.timeout = TIMEOUT_MS;
    x.onload = function () {
      if (x.status === 503) { later(); return; }
      done();
      if (dead || items[k] !== it) return;
      if (x.status !== 200 || !x.response || !x.response.size) { settle(k, 'missing'); return; }
      it.url = URL.createObjectURL(x.response);
      if (media[k].type === 'clip') { clipOrder.push(k); settle(k, 'ready'); } else decode(k);
    };
    x.onerror = x.ontimeout = later;
    x.send();
  }
  function pump() { while (!dead && active < PARALLEL && queue.length) { var k = queue.shift(); if (items[k] && items[k].state === 'loading' && !items[k].xhr && !items[k].url) fetchOne(k); } }
  function drop(k) { var it = items[k]; if (!it) return; if (it.url) URL.revokeObjectURL(it.url); delete items[k]; }

  return {
    // The list is in order of need. Everything else gives its decoded picture back; old clips are dropped entirely.
    want: function (list) {
      var keep = {}; queue = [];
      list.forEach(function (k) {
        keep[k] = true;
        if (!media[k]) return;
        var it = items[k];
        if (!it || (it.lost && Date.now() - it.failedAt > AGAIN_MS)) { items[k] = { state: 'loading', tries: 0 }; queue.push(k); }
        else if (it.state === 'loading') queue.push(k);
        else if (it.state === 'ready' && media[k].type !== 'clip' && !it.img) { it.state = 'loading'; decode(k); }
      });
      Object.keys(items).forEach(function (k) { var it = items[k]; if (!keep[k] && it.img) it.img = null; });
      var old = clipOrder.filter(function (k) { return !keep[k]; });
      while (clipOrder.length > CLIPS_KEPT && old.length) { var gone = old.shift(); clipOrder.splice(clipOrder.indexOf(gone), 1); drop(gone); }
      pump();
    },
    // A picture whose decoded copy was given back counts as not loaded yet.
    state: function (k) {
      var it = items[k]; if (!media[k]) return 'missing';
      if (!it || (it.state === 'ready' && media[k].type !== 'clip' && !it.img)) return 'none';
      return it.state;
    },
    get: function (k) { var it = items[k]; if (!it || it.state !== 'ready') return null;
      // The decoded picture knows its shape best: the server may only have guessed it.
      var meta = {}; Object.keys(media[k]).forEach(function (n) { meta[n] = media[k][n]; });
      if (it.w) { meta.w = it.w; meta.h = it.h; }
      return { k: k, meta: meta, url: it.url, img: it.img, bg: it.bg };
    },
    // Before the film plays once more, everything lost on the way gets a new chance.
    again: function () { Object.keys(items).forEach(function (k) { if (items[k].lost) delete items[k]; }); },
    fail: function (k) { if (items[k]) { items[k].state = 'missing'; items[k].lost = false; } },
    skipped: function () { return Object.keys(items).filter(function (k) { return items[k].state === 'missing'; }).length; },
    destroy: function () {
      dead = true; queue = [];
      Object.keys(items).forEach(function (k) { var it = items[k]; clearTimeout(it.timer); if (it.xhr) it.xhr.abort(); drop(k); });
    }
  };
};
