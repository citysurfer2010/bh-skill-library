// The screen of the film: loading card, transitions between scene layers, running clips, hints and the two end buttons.
window.BHFilmStage = (function () {
  'use strict';
  var F = window.BHFilmFrames; var el = F.el;
  var root = document.getElementById('film');
  var stack = el('div', 'fm-stack', root); var ui = el('div', 'fm-ui', root);
  var hint = el('div', 'fm-hint', ui); var bar = el('div', 'fm-progress', ui); var fill = el('i', '', bar);
  var buttons = el('div', 'fm-buttons', ui); var credit = el('div', 'fm-credit', ui);
  var current = null; var hintTimer = null; var loading = [];

  var pending = null; var waitTimer = null; var LOAD_MS = 2000;
  function release(video) {
    var v = video.node; v.onloadeddata = v.onerror = v.onended = null;
    if (!v.getAttribute('src')) return;
    v.pause(); v.removeAttribute('src'); v.load();
  }
  // The clip gives way to its last picture, so that the one video player is free again. Only a server without that
  // picture makes the app copy it from the video.
  function freeze(layer) {
    layer.videos.forEach(function (video) {
      var v = video.node; if (!v.parentNode) return;
      if (video.still) { video.still.style.visibility = 'visible'; release(video); v.parentNode.removeChild(v); return; }
      var c = document.createElement('canvas'); c.width = v.videoWidth || 16; c.height = v.videoHeight || 9;
      if (v.videoWidth) c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
      c.className = v.className;
      release(video); v.parentNode.replaceChild(c, v);
    });
    layer.videos = [];
  }
  function remove(node) { if (node.parentNode === stack) stack.removeChild(node); }
  // Forgets a scene that was still loading its clip.
  function drop() {
    clearTimeout(waitTimer);
    if (!pending) return;
    pending.videos.forEach(release); remove(pending.el); pending = null;
  }
  // A clip is loaded while its scene is still unseen, so that nothing fades in from black. done(ok, code): code names
  // what went wrong; ok stays true if the last picture can stand in.
  function prepare(layer, done) {
    drop();
    var video = layer.videos[0];
    if (!video) { done(true); return; }
    if (current) freeze(current);
    pending = layer; layer.el.style.opacity = '0'; stack.appendChild(layer.el);
    function ready(code) {
      if (pending !== layer) return;
      pending = null; clearTimeout(waitTimer); video.node.onloadeddata = video.node.onerror = null; layer.el.style.opacity = '';
      if (code === null) { done(true); return; }
      var stands = !!video.still;
      if (stands) freeze(layer); else { layer.videos.forEach(release); remove(layer.el); }
      done(stands, code, video.k);
    }
    video.node.onloadeddata = function () { ready(null); };
    video.node.onerror = function () { ready('e' + (video.node.error ? video.node.error.code : 0)); };
    waitTimer = setTimeout(function () { ready('zeit'); }, LOAD_MS);
    video.node.src = video.url;
    video.node.load();
  }
  // Starts the loaded clip. Only a blocked autoplay plays it silently; pause and leaving are no reason to.
  function run(layer, paused, onSound, onError) {
    var video = layer.videos[0]; if (!video) return;
    var v = video.node; var sound = !!video.meta.sound;
    layer.playing = v;
    layer.play = function () {
      var p = v.play();
      if (p && p.catch) p.catch(function (e) {
        if (e.name !== 'NotAllowedError' || layer.gone || paused()) return;
        v.muted = true; onSound(false); onError('play');
        var again = v.play(); if (again && again.catch) again.catch(function () {});
      });
    };
    // The last picture first gets two frames to appear above the video, then the video goes.
    v.onended = function () {
      if (layer.gone) return;
      onSound(false);
      if (video.still) video.still.style.visibility = 'visible';
      requestAnimationFrame(function () { requestAnimationFrame(function () { freeze(layer); }); });
    };
    if (sound) onSound(true);
    if (paused()) v.currentTime = 0.01; else layer.play();
  }

  var MOVES = {
    fade: [[{ opacity: 0 }, { opacity: 1 }], null, 1100],
    slide: [[{ transform: 'translateX(1920px)' }, { transform: 'translateX(0)' }], [{ transform: 'translateX(0)' }, { transform: 'translateX(-560px)' }], 900],
    zoom: [[{ opacity: 0, transform: 'scale(1.12)' }, { opacity: 1, transform: 'scale(1)' }], [{ transform: 'scale(1)' }, { transform: 'scale(.95)' }], 1200]
  };
  // Puts the new layer above the old one; the old one goes once it is covered.
  function swap(layer, move, quick) {
    var old = current; current = layer;
    if (old) { old.gone = true; freeze(old); }
    var cards = loading; loading = [];
    if (old) Array.prototype.slice.call(stack.children).forEach(function (c) { if (c !== old.el && c !== layer.el) stack.removeChild(c); });
    // Moving a playing element would stop it, so a prepared scene stays where it is.
    if (layer.el.parentNode !== stack) stack.appendChild(layer.el);
    var m = MOVES[move] || MOVES.fade; var ms = quick ? 350 : m[2];
    var a = F.animate(layer.entry, layer.el, m[0], ms); layer.arrival = a;
    if (old && m[1] && !quick) F.animate(old.motion, old.el, m[1], ms);
    a.onfinish = function () {
      cards.forEach(remove);
      if (!old) return;
      remove(old.el);
      old.motion.concat(old.entry).forEach(function (x) { x.cancel(); });
    };
  }
  function each(fn) { if (current) fn(current); }
  function note(text, ms) {
    clearTimeout(hintTimer); hint.textContent = text; hint.className = 'fm-hint' + (text ? ' on' : '');
    if (text && ms) hintTimer = setTimeout(function () { hint.className = 'fm-hint'; }, ms);
  }
  return {
    swap: swap, note: note, run: run, prepare: prepare, drop: drop,
    // Small in the corner of the end card.
    credit: function (text) { credit.textContent = text; credit.className = 'fm-credit' + (text ? ' on' : ''); },
    // The calm card shown while the server puts the film together.
    loading: function (title, sub) {
      var card = el('div', 'fm-scene fm-loading', stack); el('div', 'fm-bg fm-plain', card);
      var box = el('div', 'fm-words fm-cover mid centre', card);
      el('div', 'fm-title' + (title.length > 18 ? ' long' : ''), box, title); el('div', 'fm-sub', box, sub);
      var line = el('div', 'fm-wait', box); el('i', '', line);
      card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, fill: 'both' });
      loading.push(card);
    },
    pause: function (on) {
      each(function (l) {
        // Never stand still half way between two pictures.
        if (on && l.arrival) l.arrival.finish();
        l.motion.concat(l.entry).forEach(function (a) { if (a.playState === 'finished') return; if (on) a.pause(); else a.play(); });
        if (l.playing && l.playing.parentNode) { if (on) l.playing.pause(); else if (!l.playing.ended) l.play(); }
      });
    },
    // A scene chosen while paused appears complete and stands still.
    hold: function (l) {
      l.entry.forEach(function (a) { a.finish(); });
      l.motion.forEach(function (a) { a.pause(); });
    },
    progress: function (value) { bar.className = value === null ? 'fm-progress' : 'fm-progress on'; if (value !== null) fill.style.transform = 'scaleX(' + value + ')'; },
    effects: function (show) { each(function (l) { if (l.fx) l.fx.style.display = show ? '' : 'none'; else if (show) window.BHFilmFx.add(l, l.kind); }); },
    buttons: function (labels, at) {
      buttons.innerHTML = '';
      (labels || []).forEach(function (t, i) { el('span', i === at ? 'focus' : '', buttons, t); });
      buttons.className = 'fm-buttons' + (labels ? ' on' : '');
    },
    clear: function () {
      drop();
      if (current) { current.gone = true; current.videos.forEach(release); current.motion.concat(current.entry).forEach(function (x) { x.cancel(); }); }
      current = null; loading = []; stack.innerHTML = ''; note(''); this.credit(''); buttons.className = 'fm-buttons'; bar.className = 'fm-progress';
    },
    kind: function (name) { root.setAttribute('data-kind', name || 'own'); },
    show: function (on) { root.className = on ? 'on' : ''; if (!on) root.removeAttribute('data-kind'); }
  };
})();
