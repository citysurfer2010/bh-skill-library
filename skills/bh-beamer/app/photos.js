// Photo slideshow: asks for one picture at a time, loads it invisibly and cross-fades. Deliberately old JavaScript for Tizen 5.5.
window.BHPhotos = (function () {
  'use strict';
  var SPEEDS = [4, 6, 8, 12, 20]; var RETRY_MS = 8000; var MAX_FAILS = 2; var END_MS = 5000; var RESUME_MS = 3000; var START_DELAY_MS = 600; var CAP_MS = 8000; var NOTE_MS = 3000; var KEEP = 20; var FIRST_HELP_MS = 8000;
  var HELP = '◀ ▶ Blättern  ·  OK Pause  ·  ▲▼ Tempo  ·  Zurück Beenden';
  var speed = 2;
  try { var saved = SPEEDS.indexOf(Number(localStorage.getItem('bh-photo-seconds'))); if (saved >= 0) speed = saved; } catch (e) { /* without storage the default applies */ }
  function dwell() { return SPEEDS[speed] * 1000; }
  var PAUSED = 'Pausiert  ·  ◀ ▶ Blättern  ·  OK Weiter  ·  Zurück Beenden';
  var imgs = document.querySelectorAll('#photos .ph');
  var capEl = document.getElementById('ph-cap'); var noteEl = document.getElementById('ph-note'); var msgEl = document.getElementById('ph-msg');
  var run = 0; var front = 0; var lastId = ''; var shownAt = 0; var ready = null; var paused = false; var over = false; var skipWanted = false; var sticky = false; var fails = 0;
  var timer = null; var retryTimer = null; var noteTimer = null; var capTimer = null;
  var send = null; var finish = null;
  var seen = []; var at = -1; var turn = 0; // the last pictures and which of them is on

  function msg(text) { msgEl.innerHTML = ''; if (text) { var box = document.createElement('span'); box.textContent = text; msgEl.appendChild(box); } }
  function hideNote() { noteEl.className = ''; sticky = false; }
  function note(text, keep, ms) {
    noteEl.textContent = text; noteEl.className = 'on'; sticky = !!keep; clearTimeout(noteTimer);
    if (!keep) noteTimer = setTimeout(function () { if (paused) note(PAUSED, true); else hideNote(); }, ms || NOTE_MS);
  }
  function fadeCaptionLater() { clearTimeout(capTimer); capTimer = setTimeout(function () { if (!paused) capEl.className = ''; }, CAP_MS); }
  function caption(text) { if (text) capEl.textContent = text; capEl.className = text ? 'on' : ''; if (text) fadeCaptionLater(); else clearTimeout(capTimer); }

  function trouble(mine) {
    fails++;
    if (fails >= MAX_FAILS && !shownAt) msg('Die Fotos sind gerade nicht erreichbar. Zurück beendet die Anzeige.');
    else if (fails >= MAX_FAILS) note('Nächstes Foto kommt gerade nicht. Neuer Versuch läuft.', true);
    clearTimeout(retryTimer);
    retryTimer = setTimeout(function () { if (mine === run) ask('next'); }, RETRY_MS);
  }
  function ended(empty) {
    over = true; hideNote();
    msg(empty ? 'Hier gibt es keine passenden Fotos.' : 'Bilderschau zu Ende  ·  ◀ Letztes Bild  ·  Zurück Beenden');
    imgs[front].className = 'ph'; caption('');
    var mine = run;
    timer = setTimeout(function () { if (mine === run) { stop(); finish(); } }, END_MS);
  }
  // Shows a picture that is already on the Beamer. It fades in once it is decoded; a later choice wins.
  function display(photo) {
    var mine = run; var my = ++turn; var img = imgs[1 - front]; clearTimeout(timer);
    var first = !shownAt; over = false; shownAt = Date.now();
    img.onload = function () {
      if (mine !== run || my !== turn) return;
      imgs[front].className = 'ph'; front = 1 - front; imgs[front].className = 'ph on';
      caption(photo.caption); msg(''); shownAt = Date.now();
      if (first) note(HELP, false, FIRST_HELP_MS); else if (paused) note(PAUSED, true); else if (sticky) hideNote();
      showWhenDue();
    };
    img.onerror = function () { if (mine === run && my === turn) forward(); }; // broken picture: on to the next one
    img.src = photo.url;
  }
  function hasNext() { return at < seen.length - 1 || !!ready; }
  // Forward runs through the pictures already seen first, then on to the new one.
  function forward() {
    if (at < seen.length - 1) { at++; display(seen[at]); return; }
    if (!ready) return;
    if (ready.done) { ended(ready.empty); return; }
    seen.push(ready); ready = null; fails = 0;
    if (seen.length > KEEP) URL.revokeObjectURL(seen.shift().url);
    at = seen.length - 1; display(seen[at]); ask('next');
  }
  function showWhenDue() {
    if (!hasNext()) return;
    if (skipWanted) { skipWanted = false; clearTimeout(timer); forward(); return; }
    if (paused || over) return;
    clearTimeout(timer);
    timer = setTimeout(forward, shownAt ? Math.max(0, dwell() - (Date.now() - shownAt)) : 0);
  }
  // The server forgets a picture after a moment, so the Beamer keeps the last ones itself for going back.
  function load(mine, photo) {
    var x = new XMLHttpRequest();
    x.open('GET', window.BH_SCREEN_URL + '/photo/' + photo.id); x.responseType = 'blob'; x.timeout = 35000;
    x.onload = function () {
      if (mine !== run) return;
      if (x.status !== 200 || !x.response) { trouble(mine); return; }
      ready = { url: URL.createObjectURL(x.response), caption: photo.caption }; showWhenDue();
    };
    x.onerror = x.ontimeout = function () { if (mine === run) trouble(mine); };
    x.send();
  }
  function wait(mine) {
    var x = new XMLHttpRequest();
    x.open('GET', window.BH_SCREEN_URL + '/photo-wait?after=' + encodeURIComponent(lastId) + '&t=' + Date.now());
    x.timeout = 35000;
    x.onload = function () {
      if (mine !== run) return;
      var p = null; try { p = JSON.parse(x.responseText); } catch (e) { /* treated as no answer */ }
      if (x.status !== 200 || !p || !p.id) { trouble(mine); return; }
      lastId = p.id;
      // The end of an album waits its turn, so the last picture keeps its full time.
      if (p.done) { ready = p; showWhenDue(); } else load(mine, p);
    };
    x.onerror = x.ontimeout = function () { if (mine === run) trouble(mine); };
    x.send();
  }
  // At the start the request needs a moment to clear the previous show before the first wait.
  function ask(what, delay) { var mine = run; send('photos', what); if (delay) timer = setTimeout(function () { if (mine === run) wait(mine); }, delay); else wait(mine); }

  function stop() {
    run++; clearTimeout(timer); clearTimeout(retryTimer); clearTimeout(noteTimer);
    seen.concat(ready && ready.url ? [ready] : []).forEach(function (p) { URL.revokeObjectURL(p.url); }); seen = []; at = -1; ready = null; paused = false; over = false; skipWanted = false;
    imgs[0].onload = imgs[1].onload = imgs[0].onerror = imgs[1].onerror = null; imgs[0].removeAttribute('src'); imgs[1].removeAttribute('src'); imgs[0].className = 'ph'; imgs[1].className = 'ph';
    caption(''); hideNote(); msg('');
  }
  function start(id, sendRequest, onEnd) {
    stop(); send = sendRequest; finish = onEnd; lastId = ''; shownAt = 0; fails = 0; front = 0;
    msg('Fotos werden geladen …');
    ask(id, START_DELAY_MS);
  }
  function togglePause() {
    if (!shownAt || over) return;
    paused = !paused; clearTimeout(timer);
    if (paused) { note(PAUSED, true); clearTimeout(capTimer); capEl.className = seen[at] && seen[at].caption ? 'on' : ''; return; }
    note('Weiter'); fadeCaptionLater(); shownAt = Date.now() - dwell() + RESUME_MS; showWhenDue();
  }
  function skip() {
    if (!shownAt || over) return;
    if (hasNext()) { clearTimeout(timer); skipWanted = false; forward(); return; }
    skipWanted = true; note('Nächstes Foto wird geladen …', true);
  }

  // At the end back shows the last picture again, otherwise the one before.
  function previous() {
    if (!shownAt || !seen.length) return;
    skipWanted = false;
    if (over) { display(seen[at]); return; }
    if (at > 0) { at--; display(seen[at]); return; }
    note('Weiter zurück geht es nicht', paused);
  }

  // Up is faster, down is slower; the choice stays for the next show.
  function changeSpeed(dir) {
    if (!shownAt || over) return;
    speed = Math.min(SPEEDS.length - 1, Math.max(0, speed + dir));
    try { localStorage.setItem('bh-photo-seconds', String(SPEEDS[speed])); } catch (e) { /* then it applies until the app restarts */ }
    note('Bildwechsel alle ' + SPEEDS[speed] + ' Sekunden');
    showWhenDue();
  }

  return { start: start, speed: changeSpeed, stop: stop, togglePause: togglePause, skip: skip, previous: previous, note: note };
})();
