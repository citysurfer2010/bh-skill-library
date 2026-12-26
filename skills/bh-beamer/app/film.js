// Memory film: asks the server for the film of a show and plays it in time with its music. Old JavaScript for Tizen 5.5.
window.BHFilm = (function () {
  'use strict';
  var Stage = window.BHFilmStage; var Scenes = window.BHFilmScenes; var Fx = window.BHFilmFx; var Plan = window.BHFilmPlan;
  var SHOW = /^(s[0-9a-f]{12}|series[a-z]{1,20}|own[0-9a-f]{12})$/;
  var START_DELAY_MS = 600; var GIVE_UP_MS = 75000; var AHEAD = 4; var LEAD_MS = 450; var END_STAY_MS = 45000;
  var TEMPOS = [1.6, 1.3, 1, 0.8, 0.6]; var TEMPO_NAMES = ['sehr ruhig', 'ruhig', 'normal', 'flott', 'schnell'];
  var MOVES = { ski: ['slide', 'zoom'], summer: ['zoom', 'slide'], christmas: ['zoom'], shooting: [], travel: ['slide', 'zoom'], own: ['zoom'] };
  var HELP = 'OK Pause  ·  ◀ ▶ Szene  ·  ▲▼ Tempo  ·  Zurück Beenden';
  var PAUSED = 'Pausiert  ·  OK Weiter  ·  ◀ ▶ Szene  ·  Zurück Beenden';
  var tempo = 2;
  try { var t = localStorage.getItem('bh-film-tempo'); if (t !== null && TEMPOS[Number(t)]) tempo = Number(t); } catch (e) { /* default */ }
  var lastId = ''; var run = 0; var s = null; // s: everything about the running show

  function pausedText() { return PAUSED + (Fx.has(s.film.kind) ? '  ·  ▲▼ Effekte ' + (Fx.isOn() ? 'aus' : 'an') : ''); }
  function beat() { return Plan.beat(s.film, s.sound.hasMusic()); }
  function onBeat(t) { return Plan.onBeat(beat(), t); }

  function preload() {
    var list = []; var n = s.film.scenes.length; var ahead = 0;
    var add = function (k, later) { if (list.indexOf(k) < 0) { list.push(k); if (later) ahead++; } };
    for (var i = Math.max(0, s.at); i < n && ahead < AHEAD; i++) Plan.keys(s.film, s.film.scenes[i]).forEach(function (k) { add(k, i > s.at); });
    if (s.at > 0) Plan.keys(s.film, s.film.scenes[s.at - 1]).forEach(function (k) { add(k); });
    s.media.want(list);
  }
  function settled(scene) { return Plan.keys(s.film, scene).every(function (k) { var st = s.media.state(k); return st === 'ready' || st === 'missing'; }); }
  // Asks for scene i; it appears as soon as its media are there. Until then the picture stays as it is.
  function go(i, dir, quick) {
    s.want = { i: i, dir: dir, quick: quick };
    if (!s.film.scenes[i]) { if (dir > 0) finale(); else s.want = null; return; }
    var keys = Plan.keys(s.film, s.film.scenes[i]);
    if (keys.some(function (k) { return s.media.state(k) === 'none'; })) s.media.want(keys);
    arrive();
  }
  function arrive() {
    if (!s || !s.playing || !s.want) return;
    var w = s.want; var scene = s.film.scenes[w.i];
    if (!settled(scene)) return;
    var items = Plan.items(s.film, scene, s.media);
    if (!items.length && scene.type !== 'title' && scene.type !== 'chapter' && scene.type !== 'end') { go(w.i + w.dir, w.dir, w.quick); return; }
    s.want = null; s.preparing = w;
    var ms = Plan.duration(s.film, scene, beat(), TEMPOS[tempo]);
    var layer = Scenes.build(scene, items, s.film, { ms: ms, index: w.i });
    layer.kind = s.film.kind; Fx.add(layer, s.film.kind);
    var mine = run;
    Stage.prepare(layer, function (ok, code, k) {
      if (mine !== run) return;
      s.preparing = null;
      if (code) s.watch.error(code);
      // A clip that does not come and has no last picture is left out.
      if (!ok) { s.media.fail(k); go(w.i, w.dir, w.quick); return; }
      present(w, scene, layer, ms);
    });
  }
  function duck(on) { if (s) { s.sound.duck(on); if (s.hooks.duck) s.hooks.duck(on); } }
  function present(w, scene, layer, ms) {
    s.at = w.i;
    var moves = MOVES[s.film.kind] || []; var move = scene.type === 'chapter' ? 'zoom' : moves.length && w.i % 4 === 3 ? moves[Math.floor(w.i / 4) % moves.length] : 'fade';
    duck(false);
    Stage.swap(layer, move, w.quick);
    Stage.run(layer, function () { return s && s.paused; }, duck, function (code) { if (s) s.watch.error(code); });
    if (s.paused) Stage.hold(layer);
    s.until = onBeat(s.sound.now() + ms); s.over = false; Stage.buttons(null);
    Stage.credit(scene.type === 'end' && s.sound.hasMusic() ? Plan.credit(s.film.music) : '');
    s.endScene = scene.type === 'end';
    if (s.endScene) s.sound.fadeOut(ms / 1000 + 1);
    preload(); if (s.paused) progress();
  }
  function progress() { Stage.progress(s.paused ? (s.at + 1) / s.film.scenes.length : null); }
  // After the last scene the two buttons stay for a while.
  function report() {
    var numbers = s.watch && s.media && s.watch.report(s.media.skipped());
    if (numbers) s.hooks.report(numbers);
  }
  function finale() {
    if (!s.endScene) s.sound.fadeOut(4);
    report(); s.want = null; s.over = true; s.choice = 0; Stage.note(''); Stage.progress(null);
    Stage.buttons(['Noch einmal', 'Nächster Film'], 0); Stage.credit(s.sound.hasMusic() ? Plan.credit(s.film.music) : '');
    s.leaveAt = performance.now() + END_STAY_MS;
  }
  function tick() {
    if (!s || !s.playing) return;
    if (s.over) { if (performance.now() > s.leaveAt) s.hooks.done(); return; }
    if (!s.paused && !s.want && !s.preparing && s.sound.now() >= s.until - LEAD_MS) go(s.at + 1, 1);
  }
  function begin() {
    s.playing = true; s.at = -1; s.paused = false; s.over = false; s.watch = window.BHFilmWatch();
    s.sound.start(beat()); if (s.radio) s.radio();
    go(0, 1);
    Stage.note(HELP, 7000);
  }
  // Music first (file or radio), then the first pictures; the loading card stays until the first scene is ready.
  function open(film) {
    Stage.kind(film.kind);
    s.film = film; s.media = window.BHFilmMedia(s.base + '/' + s.filmId, film.media || [], function () { arrive(); });
    s.at = 0; preload(); s.at = -1;
    var m = film.music; var clips = (film.media || []).some(function (x) { return x.type === 'clip'; });
    var mine = run;
    if (m && m.src === 'film') {
      s.hooks.silence();
      s.sound.load(s.base + '/' + s.filmId + '/music', function (ok) {
        if (mine !== run) return;
        var spare = s.item.music;
        if (!ok && spare && spare.url) s.radio = function () { s.hooks.radio(spare.url, spare.label, clips); };
        begin();
      });
    } else if (m && m.url) { s.radio = function () { s.hooks.radio(m.url, m.label, clips); s.radio = null; }; begin(); }
    else { s.hooks.silence(); begin(); }
  }
  function giveUp() { var h = s.hooks; stop(); h.fallback(); }
  function wait() {
    var mine = run;
    var again = function (ms) { s.retry = setTimeout(function () { if (mine === run) wait(); }, ms); };
    if (performance.now() - s.since > GIVE_UP_MS) { giveUp(); return; }
    var x = new XMLHttpRequest(); s.xhr = x;
    x.open('GET', s.base + '-wait?after=' + encodeURIComponent(lastId) + '&t=' + Date.now()); x.timeout = 35000;
    x.onload = function () {
      if (mine !== run) return;
      if (x.status >= 500) { again(3000); return; }
      var p = null; try { p = JSON.parse(x.responseText); } catch (e) { /* an old server has no such address */ }
      if (x.status !== 200 || !p) { giveUp(); return; }
      if (!p.id) { again(500); return; }
      lastId = p.id;
      if (p.error) { message(p.error === 'empty' ? 'Hier gibt es keine passenden Fotos.' : 'Die Fotos sind gerade nicht erreichbar.'); return; }
      if (!p.film || !p.film.scenes || !p.film.scenes.length || (p.film.show && p.film.show !== s.item.id)) { again(200); return; }
      s.filmId = p.id; open(p.film);
    };
    x.onerror = x.ontimeout = function () { if (mine === run) again(3000); };
    x.send();
  }
  function message(text) { Stage.clear(); Stage.loading(text, 'Zurück beendet die Anzeige.'); s.retry = setTimeout(s.hooks.done, 8000); }

  // hooks: silence(), radio(url, label, clips), duck(on), hold(on), report(numbers), done(), next(item), fallback()
  function start(item, send, hooks) {
    stop();
    s = { item: item, hooks: hooks, base: window.BH_SCREEN_URL + '/film', sound: window.BHFilmSound(), since: performance.now() };
    Stage.show(true); Stage.loading(item.label || 'Erinnerungen', 'Dein Film wird vorbereitet');
    s.timer = setInterval(tick, 40);
    send('film', item.id);
    var mine = run; s.retry = setTimeout(function () { if (mine === run) wait(); }, START_DELAY_MS);
  }
  function stop() {
    run++;
    if (!s) return;
    if (s.paused) s.hooks.hold(false);
    report(); if (s.watch) s.watch.stop();
    clearInterval(s.timer); clearTimeout(s.retry); if (s.xhr) s.xhr.abort();
    s.sound.stop(); if (s.media) s.media.destroy();
    s = null; Stage.clear(); Stage.show(false);
  }
  function setPaused(on) {
    s.paused = on; s.sound.pause(on); s.watch.pause(on); Stage.pause(on); s.hooks.hold(on);
    Stage.note(on ? pausedText() : 'Weiter', on ? 0 : 1500); progress();
  }
  function replay() {
    var keep = s; Stage.buttons(null); keep.over = false; keep.at = -1; keep.media.again();
    keep.sound.start(beat()); if (keep.radio) keep.radio();
    go(0, 1);
  }
  function choose(at) { s.choice = at; s.leaveAt = performance.now() + END_STAY_MS; Stage.buttons(['Noch einmal', 'Nächster Film'], at); }
  function togglePause() {
    if (!s || !s.playing) return;
    if (s.over) { if (s.choice) s.hooks.next(s.item); else replay(); return; }
    setPaused(!s.paused);
  }
  function step(dir) {
    if (!s || !s.playing) return;
    if (s.over) { choose(dir > 0 ? 1 : 0); return; }
    var from = s.want ? s.want.i : s.preparing ? s.preparing.i : s.at;
    if (from + dir < 0) { Stage.note('Weiter zurück geht es nicht', 2000); return; }
    Stage.drop(); s.preparing = null; // a chosen scene replaces one still loading its clip
    if (from + dir >= s.film.scenes.length) { if (s.paused) setPaused(false); finale(); return; }
    if (dir < 0 && s.endScene) s.sound.fadeIn();
    go(from + dir, dir, true); if (s.paused) progress();
  }
  // Up is faster, down is slower. While paused the same keys switch the effects.
  function speed(dir) {
    if (!s || !s.playing || s.over) return;
    if (s.paused) {
      if (!Fx.has(s.film.kind)) return;
      Stage.effects(Fx.toggle()); Stage.pause(true); Stage.note(pausedText()); return;
    }
    var next = Math.min(TEMPOS.length - 1, Math.max(0, tempo - dir));
    if (next === tempo) { Stage.note('Tempo ' + TEMPO_NAMES[tempo], 2000); return; }
    var left = (s.until - s.sound.now()) * TEMPOS[next] / TEMPOS[tempo]; tempo = next; s.until = onBeat(s.sound.now() + left);
    try { localStorage.setItem('bh-film-tempo', String(tempo)); } catch (e) { /* then it applies until the app restarts */ }
    Stage.note('Tempo ' + TEMPO_NAMES[tempo], 2000);
  }
  return {
    isShow: function (id) { return SHOW.test(String(id)); },
    start: start, stop: stop, togglePause: togglePause, speed: speed,
    skip: function () { step(1); }, previous: function () { step(-1); },
    note: function (text) { if (s) Stage.note(text, 3000); }
  };
})();
